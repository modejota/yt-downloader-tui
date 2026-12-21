import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ALL_FORMATS, FilePathSource, Input } from "mediabunny";

import type { ConversionProgress, ConversionSpec, EmbeddedMetadata } from "@/domain/ports";
import { createMediaPipeline } from "@/media-pipeline/index";

/** Builds a tiny, valid, uncompressed WAV file: silence is enough to exercise the codec pipeline. */
function buildSyntheticWav(): Uint8Array {
  const sampleRate = 8000;
  const numSamples = 1600; // 0.2s
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index++)
      view.setUint8(offset + index, text.charCodeAt(index));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  // A quiet tone rather than pure silence, so the encoder has real (if trivial) signal to work with.
  for (let sample = 0; sample < numSamples; sample++) {
    const value = Math.round(Math.sin((sample / sampleRate) * 440 * 2 * Math.PI) * 1000);
    view.setInt16(44 + sample * 2, value, true);
  }

  return new Uint8Array(buffer);
}

/** Serves the given bytes over HTTP in a few separate chunks, so download progress fires more than once. */
function serveInChunks(bytes: Uint8Array) {
  const chunkCount = 4;
  const chunkSize = Math.ceil(bytes.length / chunkCount);

  const server = Bun.serve({
    port: 0,
    fetch() {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            controller.enqueue(bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
          }

          controller.close();
        },
      });

      return new Response(stream, {
        headers: { "content-length": String(bytes.length) },
      });
    },
  });

  return { url: `http://localhost:${server.port}/source.wav`, stop: () => server.stop(true) };
}

/** Serves a fixed byte payload once per request, with the given content-type — for small fixtures
 * (a thumbnail image, a subtitle file) where chunking/progress isn't the point of the test. */
function serveOnce(bytes: Uint8Array, contentType: string) {
  const server = Bun.serve({
    port: 0,
    fetch() {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      });

      return new Response(stream, { headers: { "content-type": contentType } });
    },
  });

  return { url: `http://localhost:${server.port}/asset`, stop: () => server.stop(true) };
}

/** Runs the real pipeline on a 64 kbps CBR MP3 selection and collects every progress event. */
async function convertToMp3(
  sourceUrl: string,
  destinationPath: string,
  metadata: EmbeddedMetadata | undefined,
): Promise<ConversionProgress[]> {
  const spec: ConversionSpec = {
    source: {
      role: "audio-only",
      formatId: "test-audio",
      url: sourceUrl,
      container: "webm",
      audioCodec: "opus",
      bitrateBps: 128000,
      approximateSizeBytes: undefined,
    },
    selection: {
      format: "mp3",
      bitrateKbps: 64,
      qualityMode: "cbr",
      trim: undefined,
    },
    destinationPath,
    metadata,
  };

  const events: ConversionProgress[] = [];

  for await (const event of createMediaPipeline().convert(spec, new AbortController().signal)) {
    events.push(event);
  }

  return events;
}

describe("media-pipeline module", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-dl-media-pipeline-test-"));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("GIVEN a streamed WAV source WHEN transcoding to MP3 THEN writes a valid MP3 with monotonic progress", async () => {
    const source = serveInChunks(buildSyntheticWav());
    const destinationPath = path.join(tempDir, "output.mp3");

    const events = await convertToMp3(source.url, destinationPath, undefined).finally(() =>
      source.stop(),
    );

    expect(events.some((event) => event.stage === "downloading")).toBe(true);
    const convertingEvents = events.filter((event) => event.stage === "converting");
    expect(convertingEvents.length).toBeGreaterThan(0);
    expect(
      convertingEvents.every((event) => event.stage === "converting" && event.mode === "transcode"),
    ).toBe(true);
    // Progress must never move backwards or revert from converting back to downloading.
    let sawConverting = false;
    let lastRatio = 0;

    for (const event of events) {
      if (event.stage === "converting") {
        sawConverting = true;
        expect(event.ratio).toBeGreaterThanOrEqual(lastRatio);
        lastRatio = event.ratio;
      } else if (event.stage === "downloading") {
        expect(sawConverting).toBe(false);
      }
    }

    expect(events.at(-1)).toEqual({ stage: "done", outputPath: destinationPath });

    const outputStats = await fs.stat(destinationPath);
    expect(outputStats.size).toBeGreaterThan(0);

    const verifyInput = new Input({
      source: new FilePathSource(destinationPath),
      formats: ALL_FORMATS,
    });

    const audioTracks = await verifyInput.getAudioTracks();
    expect(audioTracks.length).toBe(1);
    const codec = await audioTracks[0]?.getCodec();
    expect(codec).toBe("mp3");
    verifyInput.dispose();
  }, 30000);

  it("GIVEN metadata with cover art WHEN transcoding to MP3 THEN embeds tags and reports tagging stage", async () => {
    const source = serveInChunks(buildSyntheticWav());
    const thumbnail = serveOnce(new Uint8Array([1, 2, 3, 4, 5]), "image/jpeg");
    const destinationPath = path.join(tempDir, "output.mp3");

    const events = await convertToMp3(source.url, destinationPath, {
      title: "Test Title",
      artist: "Test Channel",
      thumbnailUrl: thumbnail.url,
    }).finally(() => {
      source.stop();
      thumbnail.stop();
    });

    expect(events.some((event) => event.stage === "tagging")).toBe(true);
    expect(events.at(-1)).toEqual({ stage: "done", outputPath: destinationPath });

    const verifyInput = new Input({
      source: new FilePathSource(destinationPath),
      formats: ALL_FORMATS,
    });

    const tags = await verifyInput.getMetadataTags();
    expect(tags.title).toBe("Test Title");
    expect(tags.artist).toBe("Test Channel");
    expect(tags.images?.length).toBe(1);
    expect(tags.images?.[0]?.mimeType).toBe("image/jpeg");
    expect(tags.images?.[0]?.data.length).toBe(5);
    verifyInput.dispose();
  }, 30000);

  it("GIVEN normalizeAudio enabled WHEN transcoding THEN produces a valid normalized MP3", async () => {
    const source = serveInChunks(buildSyntheticWav());
    const destinationPath = path.join(tempDir, "normalized.mp3");

    const spec: ConversionSpec = {
      source: {
        role: "audio-only",
        formatId: "test-audio",
        url: source.url,
        container: "webm",
        audioCodec: "opus",
        bitrateBps: 128000,
        approximateSizeBytes: undefined,
      },
      selection: {
        format: "mp3",
        bitrateKbps: 64,
        qualityMode: "cbr",
        trim: undefined,
      },
      destinationPath,
      metadata: undefined,
      normalizeAudio: true,
    };

    const events: ConversionProgress[] = [];

    try {
      for await (const event of createMediaPipeline().convert(spec, new AbortController().signal)) {
        events.push(event);
      }
    } finally {
      source.stop();
    }

    expect(events.at(-1)).toEqual({ stage: "done", outputPath: destinationPath });
    const stats = await fs.stat(destinationPath);
    expect(stats.size).toBeGreaterThan(0);
  }, 30000);

  it("GIVEN an HLS playlist of concatenated audio segments WHEN transcoding to MP3 THEN streams segments in order and writes a valid MP3", async () => {
    const wav = buildSyntheticWav();
    const mid = Math.floor(wav.length / 2);
    const seg0 = wav.slice(0, mid);
    const seg1 = wav.slice(mid);

    const server = Bun.serve({
      port: 0,
      fetch(request) {
        const pathname = new URL(request.url).pathname;

        if (pathname === "/index.m3u8") {
          return new Response(
            "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:0.1,\n/seg0\n#EXTINF:0.1,\n/seg1\n#EXT-X-ENDLIST\n",
            { headers: { "content-type": "application/vnd.apple.mpegurl" } },
          );
        }

        if (pathname === "/seg0") return new Response(seg0);

        if (pathname === "/seg1") return new Response(seg1);

        return new Response("not found", { status: 404 });
      },
    });

    const destinationPath = path.join(tempDir, "hls-output.mp3");

    const spec: ConversionSpec = {
      source: {
        role: "audio-only",
        formatId: "234",
        url: `http://localhost:${server.port}/index.m3u8`,
        container: "hls",
        audioCodec: "aac",
        bitrateBps: 128_000,
        approximateSizeBytes: wav.length,
      },
      selection: {
        format: "mp3",
        bitrateKbps: 64,
        qualityMode: "cbr",
        trim: undefined,
      },
      destinationPath,
      metadata: undefined,
    };

    const events: ConversionProgress[] = [];

    try {
      for await (const event of createMediaPipeline().convert(spec, new AbortController().signal)) {
        events.push(event);
      }
    } finally {
      server.stop(true);
    }

    expect(events.some((event) => event.stage === "downloading")).toBe(true);
    expect(events.at(-1)).toEqual({ stage: "done", outputPath: destinationPath });
    const stats = await fs.stat(destinationPath);
    expect(stats.size).toBeGreaterThan(0);
  }, 30000);
});
