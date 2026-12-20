import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import * as v from "valibot";

import { configFilePath } from "@/config/index";
import {
  AUDIO_QUALITY_MODES,
  LOSSLESS_AUDIO_FORMATS,
  LOSSY_AUDIO_FORMATS,
  createTrimRange,
  createVideoId,
  type MediaSelection,
} from "@/domain/media";
import type { DownloadJob } from "@/domain/queue";
import type { DownloadJobRequest, DownloadQueue, Unsubscribe } from "@/download-queue/queue";

const trimSchema = v.object({
  startSeconds: v.pipe(v.number(), v.minValue(0)),
  endSeconds: v.number(),
});

const lossySelectionSchema = v.object({
  format: v.picklist(LOSSY_AUDIO_FORMATS),
  bitrateKbps: v.union([v.literal("max"), v.pipe(v.number(), v.integer(), v.minValue(1))]),
  qualityMode: v.optional(v.picklist(AUDIO_QUALITY_MODES)),
  trim: v.optional(trimSchema),
});

const losslessSelectionSchema = v.object({
  format: v.picklist(LOSSLESS_AUDIO_FORMATS),
  bitrateKbps: v.literal("max"),
  qualityMode: v.optional(v.undefined()),
  trim: v.optional(trimSchema),
});

const persistedJobSchema = v.object({
  video: v.object({
    id: v.pipe(v.string(), v.minLength(1)),
    title: v.string(),
    channelName: v.string(),
    durationSeconds: v.number(),
    viewCount: v.number(),
    likeCount: v.optional(v.number()),
    thumbnailUrl: v.optional(v.string()),
  }),
  selection: v.union([lossySelectionSchema, losslessSelectionSchema]),
  destination: v.object({
    directoryPath: v.pipe(v.string(), v.minLength(1)),
    fileName: v.pipe(v.string(), v.minLength(1)),
  }),
  embedMetadata: v.boolean(),
  normalizeAudio: v.optional(v.boolean()),
});

const historySchema = v.array(persistedJobSchema);

export function historyFilePath(configPath: string = configFilePath()): string {
  return path.join(path.dirname(configPath), "history.json");
}

function isUnfinished(job: DownloadJob): boolean {
  return job.state.status !== "completed" && job.state.status !== "cancelled";
}

function toRequest(raw: v.InferOutput<typeof persistedJobSchema>): DownloadJobRequest {
  const trim =
    raw.selection.trim !== undefined &&
    raw.selection.trim.endSeconds > raw.selection.trim.startSeconds
      ? createTrimRange(raw.selection.trim.startSeconds, raw.selection.trim.endSeconds)
      : undefined;

  const selection: MediaSelection =
    raw.selection.format === "flac" || raw.selection.format === "wav"
      ? { format: raw.selection.format, bitrateKbps: "max", qualityMode: undefined, trim }
      : {
          format: raw.selection.format,
          bitrateKbps: raw.selection.bitrateKbps,
          qualityMode: raw.selection.qualityMode,
          trim,
        };

  return {
    video: {
      id: createVideoId(raw.video.id),
      title: raw.video.title,
      channelName: raw.video.channelName,
      durationSeconds: raw.video.durationSeconds,
      viewCount: raw.video.viewCount,
      likeCount: raw.video.likeCount,
      thumbnailUrl: raw.video.thumbnailUrl,
    },
    selection,
    destination: raw.destination,
    embedMetadata: raw.embedMetadata,
    normalizeAudio: raw.normalizeAudio,
  };
}

export function loadUnfinishedJobsSync(
  filePath: string = historyFilePath(),
): readonly DownloadJobRequest[] {
  try {
    const text = fsSync.readFileSync(filePath, "utf-8");
    const parsed = v.parse(historySchema, JSON.parse(text));

    return parsed.map(toRequest);
  } catch {
    return [];
  }
}

export async function loadUnfinishedJobs(
  filePath: string = historyFilePath(),
): Promise<readonly DownloadJobRequest[]> {
  try {
    const text = await fs.readFile(filePath, "utf-8");
    const parsed = v.parse(historySchema, JSON.parse(text));

    return parsed.map(toRequest);
  } catch {
    return [];
  }
}

export async function saveUnfinishedJobs(
  jobs: readonly DownloadJob[],
  filePath: string = historyFilePath(),
): Promise<void> {
  const unfinished = jobs.filter(isUnfinished).map((job) => ({
    video: job.video,
    selection: job.selection,
    destination: job.destination,
    embedMetadata: job.embedMetadata,
    normalizeAudio: job.normalizeAudio,
  }));

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(unfinished, null, 2));
}

/**
 * Persists unfinished queue entries whenever the set of unfinished job IDs changes,
 * avoiding disk writes on every progress tick.
 */
export function connectQueueHistory(
  queue: DownloadQueue,
  filePath: string = historyFilePath(),
): Unsubscribe {
  let lastKey = "";

  return queue.subscribe((snapshot) => {
    const key = snapshot.jobs
      .filter(isUnfinished)
      .map((job) => job.id)
      .join(",");

    if (key === lastKey) return;
    lastKey = key;
    void saveUnfinishedJobs(snapshot.jobs, filePath).catch(() => undefined);
  });
}
