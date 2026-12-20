import { AACDecoder, AACDecoderWebWorker } from "@wasm-audio-decoders/aac";
import { OpusDecoder, OpusDecoderWebWorker } from "opus-decoder";
import OpusScript from "opusscript";
import {
  AudioSample,
  CustomAudioDecoder,
  CustomAudioEncoder,
  EncodedPacket,
  registerDecoder,
  registerEncoder,
  type AudioCodec,
} from "mediabunny";

const OPUS_SAMPLE_RATES = [8000, 12000, 16000, 24000, 48000] as const;

type OpusSampleRate = (typeof OPUS_SAMPLE_RATES)[number];

/** 20ms Opus frame at any valid Opus sample rate (960 samples @ 48kHz). */
const OPUS_FRAME_DURATION_MS = 20;

const OPUS_DEFAULT_BITRATE_BPS = 128_000;

function isOpusSampleRate(rate: number): rate is OpusSampleRate {
  return OPUS_SAMPLE_RATES.some((candidate) => candidate === rate);
}

function isConstructor(value: unknown): value is (...args: never[]) => unknown {
  return typeof value === "function";
}

function toUint8Array(source: AllowSharedBufferSource): Uint8Array {
  if (source instanceof Uint8Array) return source;

  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }

  return new Uint8Array(source);
}

/** Packs planar channel arrays into a single contiguous `f32-planar` buffer for `AudioSample`. */
function packPlanarFloat32(channelData: readonly Float32Array[], frames: number): Float32Array {
  const packed = new Float32Array(channelData.length * frames);

  for (let ch = 0; ch < channelData.length; ch += 1) {
    const plane = channelData[ch];

    if (plane !== undefined) packed.set(plane.subarray(0, frames), ch * frames);
  }

  return packed;
}

class WasmOpusDecoder extends CustomAudioDecoder {
  private decoder: OpusDecoder<OpusSampleRate> | undefined;

  static override supports(codec: AudioCodec): boolean {
    return codec === "opus";
  }

  async init(): Promise<void> {
    const channels = Math.max(1, this.config.numberOfChannels);
    const sampleRate = isOpusSampleRate(this.config.sampleRate) ? this.config.sampleRate : 48000;
    const decoder = new OpusDecoder({ channels, sampleRate });
    await decoder.ready;
    this.decoder = decoder;
  }

  decode(packet: EncodedPacket): void {
    if (this.decoder === undefined) return;
    const decoded = this.decoder.decodeFrame(packet.data);

    if (decoded.samplesDecoded === 0 || decoded.channelData.length === 0) return;

    this.onSample(
      new AudioSample({
        data: packPlanarFloat32(decoded.channelData, decoded.samplesDecoded),
        format: "f32-planar",
        numberOfChannels: decoded.channelData.length,
        sampleRate: decoded.sampleRate,
        timestamp: packet.timestamp,
      }),
    );
  }

  flush(): void {
    // Opus frames are self-contained; nothing is buffered across packets.
  }

  close(): void {
    this.decoder?.free();
    this.decoder = undefined;
  }
}

class WasmAacDecoder extends CustomAudioDecoder {
  private decoder: AACDecoder | undefined;
  private isRawAac = false;

  static override supports(codec: AudioCodec): boolean {
    return codec === "aac";
  }

  async init(): Promise<void> {
    const audioSpecificConfig =
      this.config.description !== undefined ? toUint8Array(this.config.description) : undefined;

    this.isRawAac = audioSpecificConfig !== undefined;

    const decoder = new AACDecoder(
      audioSpecificConfig !== undefined ? { audioSpecificConfig } : undefined,
    );

    await decoder.ready;
    this.decoder = decoder;
  }

  async decode(packet: EncodedPacket): Promise<void> {
    if (this.decoder === undefined) return;

    const decoded = this.isRawAac
      ? await this.decoder.decodeFrames([packet.data])
      : await this.decoder.decode(packet.data);

    if (decoded.samplesDecoded === 0 || decoded.channelData.length === 0) return;

    this.onSample(
      new AudioSample({
        data: packPlanarFloat32(decoded.channelData, decoded.samplesDecoded),
        format: "f32-planar",
        numberOfChannels: decoded.channelData.length,
        sampleRate: decoded.sampleRate,
        timestamp: packet.timestamp,
      }),
    );
  }

  async flush(): Promise<void> {
    if (this.decoder === undefined || this.isRawAac) return;
    const decoded = await this.decoder.flush();

    if (decoded.samplesDecoded === 0 || decoded.channelData.length === 0) return;

    this.onSample(
      new AudioSample({
        data: packPlanarFloat32(decoded.channelData, decoded.samplesDecoded),
        format: "f32-planar",
        numberOfChannels: decoded.channelData.length,
        sampleRate: decoded.sampleRate,
        timestamp: 0,
      }),
    );
  }

  close(): void {
    this.decoder?.free();
    this.decoder = undefined;
  }
}

/** Builds a 19-byte RFC 7845 OpusHead identification header for Ogg/WebM muxing. */
function buildOpusHead(channels: number, sampleRate: number, preSkip = 312): Uint8Array {
  const header = new Uint8Array(19);
  const view = new DataView(header.buffer);
  const magic = "OpusHead";

  for (let i = 0; i < magic.length; i += 1) header[i] = magic.charCodeAt(i);
  header[8] = 1;
  header[9] = channels;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, sampleRate, true);
  view.setInt16(16, 0, true);
  header[18] = 0;

  return header;
}

/**
 * Encodes PCM audio into raw Opus frames using libopus (asm.js/JS build so single-file
 * executables never depend on external `.wasm` paths on disk).
 */
class WasmOpusEncoder extends CustomAudioEncoder {
  private encoder: OpusScript | undefined;
  private sampleRate: OpusSampleRate = 48000;
  private channels = 2;
  private frameSize = 960;
  private pending = new Int16Array(0);
  private nextTimestamp: number | undefined;
  private emittedMeta = false;

  static override supports(codec: AudioCodec, config: AudioEncoderConfig): boolean {
    return (
      codec === "opus" &&
      config.numberOfChannels >= 1 &&
      config.numberOfChannels <= 2 &&
      isOpusSampleRate(config.sampleRate)
    );
  }

  init(): void {
    this.sampleRate = isOpusSampleRate(this.config.sampleRate) ? this.config.sampleRate : 48000;
    this.channels = Math.min(2, Math.max(1, this.config.numberOfChannels));
    this.frameSize = (this.sampleRate * OPUS_FRAME_DURATION_MS) / 1000;

    // `wasm: false` uses the inlined pure-JS asm.js build so `bun build --compile` works with zero
    // external .wasm sidecar files.
    const encoder = new OpusScript(this.sampleRate, this.channels, OpusScript.Application.AUDIO, {
      wasm: false,
    });

    const bitrate = this.config.bitrate ?? OPUS_DEFAULT_BITRATE_BPS;
    encoder.setBitrate(Math.max(6_000, Math.min(510_000, Math.round(bitrate))));
    this.encoder = encoder;
  }

  encode(audioSample: AudioSample): void {
    if (this.encoder === undefined) return;

    if (this.nextTimestamp === undefined) this.nextTimestamp = audioSample.timestamp;

    const interleaved = new Int16Array(audioSample.numberOfFrames * this.channels);
    audioSample.copyTo(interleaved, { planeIndex: 0, format: "s16" });

    const combined = new Int16Array(this.pending.length + interleaved.length);
    combined.set(this.pending, 0);
    combined.set(interleaved, this.pending.length);

    const samplesPerFrame = this.frameSize * this.channels;
    let offset = 0;

    while (offset + samplesPerFrame <= combined.length) {
      const frame = combined.subarray(offset, offset + samplesPerFrame);
      this.emitFrame(frame);
      offset += samplesPerFrame;
    }

    this.pending = combined.slice(offset);
  }

  flush(): void {
    if (this.encoder === undefined || this.pending.length === 0) return;
    const samplesPerFrame = this.frameSize * this.channels;
    const padded = new Int16Array(samplesPerFrame);
    padded.set(this.pending);
    this.emitFrame(padded);
    this.pending = new Int16Array(0);
  }

  close(): void {
    this.encoder?.delete();
    this.encoder = undefined;
    this.pending = new Int16Array(0);
  }

  private emitFrame(frame: Int16Array): void {
    if (this.encoder === undefined) return;
    const pcmBytes = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength);
    const encoded = this.encoder.encode(pcmBytes, this.frameSize);
    const duration = this.frameSize / this.sampleRate;
    const timestamp = this.nextTimestamp ?? 0;
    this.nextTimestamp = timestamp + duration;

    const packet = new EncodedPacket(new Uint8Array(encoded), "key", timestamp, duration);

    if (!this.emittedMeta) {
      this.emittedMeta = true;
      this.onPacket(packet, {
        decoderConfig: {
          codec: "opus",
          numberOfChannels: this.channels,
          sampleRate: this.sampleRate,
          description: buildOpusHead(this.channels, this.sampleRate),
        },
      });
    } else {
      this.onPacket(packet);
    }
  }
}

export function registerWasmAudioCodecs(): void {
  // Prevent Bun's tree-shaker from dropping worker classes referenced by top-level `assignNames()`
  // inside `@wasm-audio-decoders/aac` and `opus-decoder` (both declare `"sideEffects": false`).
  if (!isConstructor(AACDecoderWebWorker) || !isConstructor(OpusDecoderWebWorker)) {
    throw new Error("WASM audio decoder bindings failed to initialize.");
  }

  registerDecoder(WasmOpusDecoder);
  registerDecoder(WasmAacDecoder);
  registerEncoder(WasmOpusEncoder);
}
