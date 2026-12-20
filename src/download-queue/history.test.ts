import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createVideoId } from "@/domain/media";
import type { DownloadJob } from "@/domain/queue";
import { loadUnfinishedJobs, saveUnfinishedJobs } from "@/download-queue/history";

function sampleJob(id: string, status: DownloadJob["state"]): DownloadJob {
  return {
    // JUSTIFICATION: test fixture; DownloadJobId is an opaque nominal brand with no runtime invariant.
    id: id as DownloadJob["id"],
    video: {
      id: createVideoId(`vid-${id}`),
      title: `Track ${id}`,
      channelName: "Artist",
      durationSeconds: 180,
      viewCount: 1000,
      likeCount: undefined,
      thumbnailUrl: undefined,
    },
    selection: {
      format: "mp3",
      bitrateKbps: 192,
      qualityMode: "vbr",
      trim: undefined,
    },
    destination: { directoryPath: "/tmp", fileName: `track-${id}.mp3` },
    embedMetadata: true,
    normalizeAudio: true,
    state: status,
  };
}

describe("queue history persistence", () => {
  let tempDir: string;
  let filePath: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-dl-history-test-"));
    filePath = path.join(tempDir, "history.json");
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("GIVEN a mix of finished and unfinished jobs WHEN saving history THEN restores only unfinished jobs", async () => {
    await saveUnfinishedJobs(
      [
        sampleJob("1", { status: "completed", outputPath: "/tmp/track-1.mp3" }),
        sampleJob("2", { status: "pending" }),
        sampleJob("3", { status: "error", message: "offline", retryable: true }),
        sampleJob("4", { status: "cancelled" }),
      ],
      filePath,
    );

    const restored = await loadUnfinishedJobs(filePath);
    expect(restored).toHaveLength(2);
    expect(restored.map((job) => job.video.title)).toEqual(["Track 2", "Track 3"]);
    expect(restored[0]?.normalizeAudio).toBe(true);
  });

  it("GIVEN a missing or corrupted history file WHEN loading history THEN returns an empty list", async () => {
    expect(await loadUnfinishedJobs(filePath)).toEqual([]);
    await fs.writeFile(filePath, "{not valid json");
    expect(await loadUnfinishedJobs(filePath)).toEqual([]);
  });
});
