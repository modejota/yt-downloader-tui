import { registerAacEncoder } from "@mediabunny/aac-encoder";
import { registerFlacEncoder } from "@mediabunny/flac-encoder";
import { registerMp3Encoder } from "@mediabunny/mp3-encoder";
import { ALL_FORMATS, Input, ReadableStreamSource } from "mediabunny";

import { DomainError } from "@/errors/domain-error";
import type { FormatCandidate } from "@/domain/media";
import { parseHlsMediaPlaylist } from "@/extraction/hls";
import { registerWasmAudioCodecs } from "@/media-pipeline/wasm-codecs";

const HLS_SEGMENT_CONCURRENCY = 6;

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

async function fetchOk(url: string, signal: AbortSignal): Promise<Response> {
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

  return response;
}

/**
 * Downloads an HLS audio media playlist's segments with bounded concurrency and emits them in
 * strict sequential order so mediabunny reads a contiguous ADTS AAC stream.
 */
async function openHlsStreamedInput(
  candidate: FormatCandidate,
  signal: AbortSignal,
  onDownloadProgress: (bytesReceived: number, bytesTotal: number | undefined) => void,
): Promise<Input> {
  const playlistResponse = await fetchOk(candidate.url, signal);
  const segmentUrls = parseHlsMediaPlaylist(await playlistResponse.text(), candidate.url);

  if (segmentUrls.length === 0) {
    throw new DomainError("network", "The HLS media playlist contained no segments.", {
      url: candidate.url,
    });
  }

  const bytesTotal = candidate.approximateSizeBytes;
  const streamController = new AbortController();

  const onParentAbort = () => streamController.abort(signal.reason);

  if (signal.aborted) {
    streamController.abort(signal.reason);
  } else {
    signal.addEventListener("abort", onParentAbort, { once: true });
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const pending = new Map<number, Promise<Uint8Array>>();
      let nextToFetch = 0;
      let bytesReceived = 0;

      const scheduleFetch = (index: number): void => {
        const segmentUrl = segmentUrls[index];

        if (segmentUrl === undefined) return;

        const promise = fetchOk(segmentUrl, streamController.signal).then(async (res) => {
          const buffer = await res.arrayBuffer();

          return new Uint8Array(buffer);
        });

        // Prevent unhandled rejection warnings if an earlier segment fails and aborts the rest.
        promise.catch(() => undefined);
        pending.set(index, promise);
      };

      try {
        const initialBatch = Math.min(HLS_SEGMENT_CONCURRENCY, segmentUrls.length);

        for (let index = 0; index < initialBatch; index += 1) {
          scheduleFetch(nextToFetch);
          nextToFetch += 1;
        }

        for (let index = 0; index < segmentUrls.length; index += 1) {
          const segmentPromise = pending.get(index);
          pending.delete(index);

          if (segmentPromise === undefined) break;

          const chunk = await segmentPromise;

          if (streamController.signal.aborted) break;

          if (nextToFetch < segmentUrls.length) {
            scheduleFetch(nextToFetch);
            nextToFetch += 1;
          }

          bytesReceived += chunk.byteLength;
          onDownloadProgress(bytesReceived, bytesTotal);
          controller.enqueue(chunk);
        }

        if (!streamController.signal.aborted) {
          controller.close();
        }
      } catch (cause) {
        streamController.abort();
        controller.error(cause);
      } finally {
        signal.removeEventListener("abort", onParentAbort);
      }
    },
    cancel() {
      streamController.abort();
      signal.removeEventListener("abort", onParentAbort);
    },
  });

  return new Input({ source: new ReadableStreamSource(stream), formats: ALL_FORMATS });
}

/** Opens the candidate's URL as a streamed mediabunny Input, reporting cumulative bytes as they arrive. */
export async function openStreamedInput(
  candidate: FormatCandidate,
  signal: AbortSignal,
  onDownloadProgress: (bytesReceived: number, bytesTotal: number | undefined) => void,
): Promise<Input> {
  if (candidate.container === "hls") {
    return openHlsStreamedInput(candidate, signal, onDownloadProgress);
  }

  const { url } = candidate;
  const response = await fetchOk(url, signal);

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
