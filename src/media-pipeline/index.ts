import type { MetadataTags } from "mediabunny";

import { DomainError } from "@/errors/domain-error";
import type { ConversionProgress, ConversionSpec, MediaPipeline } from "@/domain/ports";
import { createProgressChannel } from "@/media-pipeline/progress-channel";

type PushProgress = (event: ConversionProgress) => void;

/** Minimum interval between consecutive progress updates to avoid flooding the TUI renderer. */
const PROGRESS_THROTTLE_MS = 60;

export function createMediaPipeline(): MediaPipeline {
  return { convert };
}

async function* convert(
  spec: ConversionSpec,
  signal: AbortSignal,
): AsyncGenerator<ConversionProgress> {
  const channel = createProgressChannel<ConversionProgress>();
  runConversion(spec, channel.push, signal).then(channel.close, (cause: unknown) =>
    channel.fail(signal.aborted ? cause : toDomainError(cause)),
  );

  yield* channel.stream();
}

/** One stream in, one file out: the audio track of a progressive or audio-only source. */
async function runConversion(
  spec: ConversionSpec,
  push: PushProgress,
  signal: AbortSignal,
): Promise<void> {
  // Load mediabunny and WASM codecs lazily on first download so TUI startup stays fast and light.
  const [
    { Conversion, FilePathTarget, Output },
    { planAudioConversion },
    { ensureCodecsRegistered, openStreamedInput },
    { fetchMetadataTags },
  ] = await Promise.all([
    import("mediabunny"),
    import("@/media-pipeline/conversion-plan"),
    import("@/media-pipeline/streamed-input"),
    import("@/media-pipeline/tagging"),
  ]);

  ensureCodecsRegistered();

  // Fetch cover art up front so tagging never resets an in-progress download/conversion bar.
  let metadataTags: MetadataTags | undefined;

  if (spec.metadata !== undefined) {
    push({ stage: "tagging" });
    metadataTags = await fetchMetadataTags(spec.metadata, signal);
  }

  // Track a single monotonic high-water mark and suppress downloading events once conversion
  // starts so concurrent HTTP chunk arrivals and codec callbacks never make the bar jump back.
  let conversionStarted = false;
  let highWaterMark = 0;
  let lastProgressAt = 0;

  const input = await openStreamedInput(spec.source, signal, (bytesReceived, bytesTotal) => {
    if (conversionStarted) return;

    const now = performance.now();
    const isComplete = bytesTotal !== undefined && bytesReceived >= bytesTotal;

    if (!isComplete && lastProgressAt > 0 && now - lastProgressAt < PROGRESS_THROTTLE_MS) return;

    lastProgressAt = now;

    if (bytesTotal !== undefined && bytesTotal > 0) {
      highWaterMark = Math.max(highWaterMark, Math.min(1, bytesReceived / bytesTotal));
    }

    push({ stage: "downloading", bytesReceived, bytesTotal });
  });

  try {
    const plan = planAudioConversion(spec.source, spec.selection, spec.normalizeAudio ?? false);

    const output = new Output({
      format: plan.outputFormat,
      target: new FilePathTarget(spec.destinationPath),
    });

    const conversion = await Conversion.init({
      input,
      output,
      audio: plan.audio,
      video: { discard: true },
      trim: plan.trim,
      composable: true,
    });

    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks.map((discarded) => discarded.reason).join(", ");

      throw new DomainError("conversion", "Could not prepare the media conversion.", { reasons });
    }

    if (metadataTags !== undefined) {
      output.setMetadataTags(metadataTags);
    }

    conversionStarted = true;
    lastProgressAt = 0;
    conversion.onProgress = (rawRatio) => {
      const clamped = Math.min(1, Math.max(0, rawRatio));
      const monotonic = Math.max(highWaterMark, clamped);
      const now = performance.now();

      if (monotonic < 1 && lastProgressAt > 0 && now - lastProgressAt < PROGRESS_THROTTLE_MS) {
        return;
      }

      highWaterMark = monotonic;
      lastProgressAt = now;
      push({ stage: "converting", ratio: monotonic, mode: plan.mode });
    };

    // Wire the AbortSignal to mediabunny's own cancel() so an in-flight conversion stops promptly.
    const cancel = () => void Promise.all([conversion.cancel(), output.cancel()]);
    signal.addEventListener("abort", cancel, { once: true });

    try {
      await output.start();
      await conversion.execute();
      await output.finalize();
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  } finally {
    input.dispose();
  }

  push({ stage: "done", outputPath: spec.destinationPath });
}

function toDomainError(cause: unknown): DomainError {
  if (cause instanceof DomainError) return cause;

  if (cause instanceof Error) {
    return new DomainError("conversion", "The media could not be converted.", {
      message: cause.message,
    });
  }

  return new DomainError("unknown", "An unexpected error occurred while processing the media.");
}
