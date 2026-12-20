import { registerAacEncoder } from "@mediabunny/aac-encoder";
import { registerFlacEncoder } from "@mediabunny/flac-encoder";
import { registerMp3Encoder } from "@mediabunny/mp3-encoder";
import { ALL_FORMATS, Input, ReadableStreamSource } from "mediabunny";

import { DomainError } from "@/errors/domain-error";
import type { FormatCandidate } from "@/domain/media";
import { registerWasmAudioCodecs } from "@/media-pipeline/wasm-codecs";

let codecsRegistered = false;

/**
 * Registers pure-WASM audio decoders (Opus, AAC) and encoders (MP3, AAC, FLAC, Opus) once per
 * process. PCM/WAV is handled natively by mediabunny. No FFmpeg or native bindings required.
 */
export function ensureCodecsRegistered(): void {
  if (codecsRegistered) return;
  codecsRegistered = true;
  registerWasmAudioCodecs();
  registerMp3Encoder();
  registerAacEncoder();
  registerFlacEncoder();
}

/** Opens the candidate's URL as a streamed mediabunny Input, reporting cumulative bytes as they arrive. */
export async function openStreamedInput(
  candidate: FormatCandidate,
  signal: AbortSignal,
  onDownloadProgress: (bytesReceived: number, bytesTotal: number | undefined) => void,
): Promise<Input> {
  const { url } = candidate;

  const response = await fetch(url, { signal }).catch((cause: unknown) => {
    if (signal.aborted) throw cause;
    throw new DomainError("network", "Could not connect to download the media stream.", { url });
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new DomainError("rate-limited", "The media stream rate-limited this request (429).", {
        url,
        status: "429",
      });
    }

    throw new DomainError("network", `The media stream responded with status ${response.status}.`, {
      url,
      status: String(response.status),
    });
  }

  if (response.body === null) {
    throw new DomainError("network", "The source stream returned no data.", { url });
  }

  const contentLength = response.headers.get("content-length");
  const bytesTotal = contentLength === null ? undefined : Number(contentLength);
  let bytesReceived = 0;

  const trackedBody = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytesReceived += chunk.byteLength;
        onDownloadProgress(bytesReceived, bytesTotal);
        controller.enqueue(chunk);
      },
    }),
  );

  return new Input({ source: new ReadableStreamSource(trackedBody), formats: ALL_FORMATS });
}
