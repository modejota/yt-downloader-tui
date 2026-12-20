import { parseArgs } from "node:util";

import { loadDefaults } from "@/config/index";
import { DUPLICATE_POLICIES, type Defaults, type DuplicatePolicy } from "@/domain/config";
import {
  AUDIO_FORMATS,
  AUDIO_QUALITY_MODES,
  isLossyAudioFormat,
  outputExtension,
  type AudioBitrate,
  type AudioOutputFormat,
  type AudioQualityMode,
  type MediaSelection,
  type Video,
} from "@/domain/media";
import { createDownloadQueue } from "@/download-queue/queue";
import { failureMessage } from "@/errors/human-message";
import { createYoutubeExtractionService } from "@/extraction/index";
import {
  ensureWritable,
  resolveDestinationWithPolicy,
  resolveDownloadDirectory,
} from "@/filesystem/index";
import { applyLanguage } from "@/i18n/index";
import { createMediaPipeline } from "@/media-pipeline/index";
import { APP_VERSION } from "@/updater/index";

export type CliCommand =
  | { readonly kind: "tui" }
  | { readonly kind: "version" }
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "download";
      readonly url: string;
      readonly format?: AudioOutputFormat;
      readonly bitrate?: AudioBitrate;
      readonly mode?: AudioQualityMode;
      readonly outDir?: string;
      readonly duplicates?: DuplicatePolicy;
      readonly normalize?: boolean;
      readonly noMetadata?: boolean;
    };

export const CLI_HELP_TEXT = `yt-downloader-tui v${APP_VERSION}

Usage:
  yt-downloader-tui                       Launch interactive TUI
  yt-downloader-tui <url> [options]       Download audio headlessly

Options:
  -f, --format <fmt>       Audio format: ${AUDIO_FORMATS.join(", ")}
  -b, --bitrate <kbps>     Bitrate in kbps (e.g. 320, 192) or "max"
  -m, --mode <mode>        Quality mode: ${AUDIO_QUALITY_MODES.join(", ")}
  -o, --out <dir>          Destination folder
      --duplicates <mode>  Existing file policy: ${DUPLICATE_POLICIES.join(", ")}
      --normalize          Normalize audio loudness (-14 dBFS RMS)
      --no-metadata        Skip embedding title/artist/cover art
  -v, --version            Show version
  -h, --help               Show this help
`;

function parseChoice<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  flag: string,
):
  | { readonly ok: true; readonly value: T | undefined }
  | { readonly ok: false; readonly error: string } {
  if (value === undefined) return { ok: true, value: undefined };
  const lowered = value.toLowerCase();
  if ((allowed as readonly string[]).includes(lowered)) {
    return { ok: true, value: lowered as T };
  }
  return {
    ok: false,
    error: `Invalid ${flag} "${value}". Expected one of: ${allowed.join(", ")}.`,
  };
}

function parseBitrate(
  value: string | undefined,
):
  | { readonly ok: true; readonly value: AudioBitrate | undefined }
  | { readonly ok: false; readonly error: string } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value.toLowerCase() === "max") return { ok: true, value: "max" };
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1) {
    return { ok: false, error: `Invalid --bitrate "${value}". Use a positive integer or "max".` };
  }
  return { ok: true, value: num };
}

export function parseCliArgs(argv: readonly string[]): CliCommand {
  if (argv.length === 0) return { kind: "tui" };

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        format: { type: "string", short: "f" },
        bitrate: { type: "string", short: "b" },
        mode: { type: "string", short: "m" },
        out: { type: "string", short: "o" },
        duplicates: { type: "string" },
        normalize: { type: "boolean" },
        "no-metadata": { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (cause) {
    return {
      kind: "error",
      message: cause instanceof Error ? cause.message : "Invalid command-line arguments.",
    };
  }

  if (parsed.values["help"] === true) return { kind: "help" };
  if (parsed.values["version"] === true) return { kind: "version" };

  const url = parsed.positionals[0];
  if (url === undefined) {
    return {
      kind: "error",
      message: "A YouTube URL is required when passing CLI download options.",
    };
  }

  const format = parseChoice(
    parsed.values["format"] as string | undefined,
    AUDIO_FORMATS,
    "--format",
  );
  if (!format.ok) return { kind: "error", message: format.error };

  const bitrate = parseBitrate(parsed.values["bitrate"] as string | undefined);
  if (!bitrate.ok) return { kind: "error", message: bitrate.error };

  const mode = parseChoice(
    parsed.values["mode"] as string | undefined,
    AUDIO_QUALITY_MODES,
    "--mode",
  );
  if (!mode.ok) return { kind: "error", message: mode.error };

  const duplicates = parseChoice(
    parsed.values["duplicates"] as string | undefined,
    DUPLICATE_POLICIES,
    "--duplicates",
  );
  if (!duplicates.ok) return { kind: "error", message: duplicates.error };

  return {
    kind: "download",
    url,
    format: format.value,
    bitrate: bitrate.value,
    mode: mode.value,
    outDir: parsed.values["out"] as string | undefined,
    duplicates: duplicates.value,
    normalize: parsed.values["normalize"] === true ? true : undefined,
    noMetadata: parsed.values["no-metadata"] === true ? true : undefined,
  };
}

function buildSelection(
  command: Extract<CliCommand, { kind: "download" }>,
  defaults: Defaults,
): MediaSelection {
  const format = command.format ?? defaults.defaultAudioFormat;
  if (!isLossyAudioFormat(format)) {
    return { format, bitrateKbps: "max", qualityMode: undefined, trim: undefined };
  }
  return {
    format,
    bitrateKbps: command.bitrate ?? defaults.defaultAudioBitrateKbps,
    qualityMode: command.mode ?? defaults.defaultAudioQualityMode,
    trim: undefined,
  };
}

/**
 * Handles CLI invocations (`--version`, `--help`, or `<url> [flags]`).
 * Returns `false` when no CLI arguments were passed so the caller launches the interactive TUI.
 */
export async function runCliIfRequested(argv: readonly string[]): Promise<boolean> {
  const command = parseCliArgs(argv);
  if (command.kind === "tui") return false;

  if (command.kind === "version") {
    console.log(`yt-downloader-tui v${APP_VERSION}`);
    return true;
  }
  if (command.kind === "help") {
    console.log(CLI_HELP_TEXT);
    return true;
  }
  if (command.kind === "error") {
    console.error(`Error: ${command.message}\nRun with --help for usage.`);
    process.exitCode = 1;
    return true;
  }

  const defaults = await loadDefaults();
  await applyLanguage(defaults.language);

  const extraction = createYoutubeExtractionService();
  const mediaPipeline = createMediaPipeline();
  const signal = new AbortController().signal;

  try {
    const resolved = await extraction.resolveSource(command.url, signal);
    const selection = buildSelection(command, defaults);
    const duplicatePolicy = command.duplicates ?? defaults.duplicatePolicy;
    const embedMetadata = command.noMetadata === true ? false : defaults.embedMetadata;
    const normalizeAudio = command.normalize ?? defaults.normalizeAudio;
    const baseFolder = command.outDir ?? defaults.downloadFolder;

    let videos: Video[];
    let directoryPath: string;

    if (resolved.kind === "video") {
      videos = [resolved.video];
      directoryPath = await resolveDownloadDirectory(baseFolder, undefined);
    } else {
      directoryPath = await resolveDownloadDirectory(baseFolder, resolved.playlist.title);
      videos = [];
      let pageToken: string | undefined;
      do {
        const page = await extraction.listPlaylistItems(resolved.playlist.id, pageToken, signal);
        videos.push(...page.items);
        pageToken = page.nextPageToken;
      } while (pageToken !== undefined);
    }

    await ensureWritable(directoryPath);
    const ext = outputExtension(selection);
    const queue = createDownloadQueue({
      extraction,
      mediaPipeline,
      maxConcurrentDownloads: defaults.maxConcurrentDownloads,
    });

    const isPlaylist = resolved.kind === "playlist";
    const indexWidth = Math.max(2, String(videos.length).length);
    let enqueued = 0;

    for (let i = 0; i < videos.length; i += 1) {
      const video = videos[i]!;
      const baseName = isPlaylist
        ? `${String(i + 1).padStart(indexWidth, "0")} - ${video.title}`
        : video.title;
      const dest = await resolveDestinationWithPolicy(
        directoryPath,
        baseName,
        ext,
        duplicatePolicy,
      );
      if (dest.kind === "skipped") {
        console.log(`Skipped (exists): ${dest.destination.fileName}`);
        continue;
      }
      queue.enqueue({
        video,
        selection,
        destination: dest.destination,
        embedMetadata,
        normalizeAudio,
      });
      enqueued += 1;
    }

    if (enqueued === 0) return true;

    const failed = await new Promise<number>((resolve) => {
      const announced = new Set<string>();
      const unsubscribe = queue.subscribe((snapshot) => {
        let doneCount = 0;
        let errorCount = 0;
        for (const job of snapshot.jobs) {
          if (job.state.status === "completed") {
            doneCount += 1;
            if (!announced.has(job.id)) {
              announced.add(job.id);
              console.log(`Saved: ${job.state.outputPath}`);
            }
          } else if (job.state.status === "error") {
            doneCount += 1;
            errorCount += 1;
            if (!announced.has(job.id)) {
              announced.add(job.id);
              console.error(`Failed (${job.video.title}): ${job.state.message}`);
            }
          } else if (job.state.status === "cancelled") {
            doneCount += 1;
          }
        }
        if (doneCount >= enqueued) {
          unsubscribe();
          resolve(errorCount);
        }
      });
    });

    if (failed > 0) process.exitCode = 1;
  } catch (cause) {
    console.error(`Error: ${failureMessage(cause, "Download failed.")}`);
    process.exitCode = 1;
  }

  return true;
}
