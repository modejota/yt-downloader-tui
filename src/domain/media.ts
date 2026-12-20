import type { Brand } from "@/domain/brand";

export type VideoId = Brand<string, "VideoId">;
export type PlaylistId = Brand<string, "PlaylistId">;

/** YouTube ids are opaque tokens; the only invariant the brand carries is that one is present. */
export function createVideoId(value: string): VideoId {
  if (value.length === 0) throw new RangeError("A video id cannot be empty.");
  return value as VideoId;
}

export function createPlaylistId(value: string): PlaylistId {
  if (value.length === 0) throw new RangeError("A playlist id cannot be empty.");
  return value as PlaylistId;
}

export type Video = {
  readonly id: VideoId;
  readonly title: string;
  readonly channelName: string;
  readonly durationSeconds: number;
  readonly viewCount: number;
  readonly likeCount: number | undefined;
  readonly thumbnailUrl: string | undefined;
};

export type Playlist = {
  readonly id: PlaylistId;
  readonly title: string;
  readonly videoCount: number;
};

export type SourceContainer = "mp4" | "webm";
export type SourceVideoCodec = "av1" | "h264" | "h265" | "vp9";
export type SourceAudioCodec = "aac" | "opus";

type BaseFormatCandidate = {
  readonly formatId: string;
  /** Ready-to-fetch HTTPS URL; extraction resolves signature deciphering before returning. */
  readonly url: string;
  readonly container: SourceContainer;
  readonly audioCodec: SourceAudioCodec;
  readonly bitrateBps: number;
  readonly approximateSizeBytes: number | undefined;
};

/** A concrete downloadable audio-bearing stream YouTube offers for a Video. */
export type FormatCandidate =
  | (BaseFormatCandidate & {
      readonly role: "progressive";
      readonly videoCodec: SourceVideoCodec;
      readonly heightPixels: number;
    })
  | (BaseFormatCandidate & { readonly role: "audio-only" });

export const LOSSY_AUDIO_FORMATS = ["mp3", "aac", "opus"] as const;
export const LOSSLESS_AUDIO_FORMATS = ["flac", "wav"] as const;
export const AUDIO_FORMATS = [...LOSSY_AUDIO_FORMATS, ...LOSSLESS_AUDIO_FORMATS] as const;
export const AUDIO_QUALITY_MODES = ["cbr", "vbr"] as const;
export const AUDIO_BITRATES: readonly AudioBitrate[] = ["max", 320, 256, 192, 128, 96];

export type LossyAudioFormat = (typeof LOSSY_AUDIO_FORMATS)[number];
export type LosslessAudioFormat = (typeof LOSSLESS_AUDIO_FORMATS)[number];
export type AudioOutputFormat = (typeof AUDIO_FORMATS)[number];
export type AudioQualityMode = (typeof AUDIO_QUALITY_MODES)[number];
export type AudioBitrate = number | "max";

export const AUDIO_EXTENSIONS = {
  mp3: "mp3",
  aac: "m4a",
  opus: "opus",
  flac: "flac",
  wav: "wav",
} as const satisfies Record<AudioOutputFormat, string>;

export function isLossyAudioFormat(format: AudioOutputFormat): format is LossyAudioFormat {
  return (LOSSY_AUDIO_FORMATS as readonly string[]).includes(format);
}

export function outputExtension(selection: Pick<MediaSelection, "format">): string {
  return AUDIO_EXTENSIONS[selection.format];
}

export type TrimRange = {
  readonly startSeconds: number;
  readonly endSeconds: number;
};

/** Guards the only real invariant of a trim range: a positive, non-empty interval. */
export function createTrimRange(startSeconds: number, endSeconds: number): TrimRange {
  if (startSeconds < 0) throw new RangeError("The trim start cannot be negative.");
  if (endSeconds <= startSeconds) {
    throw new RangeError("The trim end must be greater than the start.");
  }
  return { startSeconds, endSeconds };
}

export type LossyAudioSelection = {
  readonly format: LossyAudioFormat;
  readonly bitrateKbps: AudioBitrate;
  readonly qualityMode: AudioQualityMode | undefined;
  readonly trim: TrimRange | undefined;
};

export type LosslessAudioSelection = {
  readonly format: LosslessAudioFormat;
  readonly bitrateKbps: "max";
  readonly qualityMode: undefined;
  readonly trim: TrimRange | undefined;
};

/** Discriminated by `format` so lossless outputs cannot carry a lossy bitrate or mode. */
export type MediaSelection = LossyAudioSelection | LosslessAudioSelection;
