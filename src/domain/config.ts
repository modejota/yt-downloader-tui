import type { AudioBitrate, AudioOutputFormat, AudioQualityMode } from "@/domain/media";

export const QUEUE_PANEL_POSITIONS = ["bottom", "top", "left", "right"] as const;

export type QueuePanelPosition = (typeof QUEUE_PANEL_POSITIONS)[number];

/** `"system"` resolves to the OS locale at startup. */
export const LANGUAGES = ["system", "en", "es"] as const;

export type Language = (typeof LANGUAGES)[number];

/** What to do when a destination filename already exists on disk. */
export const DUPLICATE_POLICIES = ["rename", "overwrite", "skip"] as const;

export type DuplicatePolicy = (typeof DUPLICATE_POLICIES)[number];

/** Persisted user preferences that pre-fill every selector. */
export type Defaults = {
  readonly language: Language;
  readonly defaultAudioFormat: AudioOutputFormat;
  readonly defaultAudioBitrateKbps: AudioBitrate;
  readonly defaultAudioQualityMode: AudioQualityMode;
  readonly downloadFolder: string;
  readonly maxConcurrentDownloads: number;
  readonly searchResultsCount: number;
  readonly queuePanelPosition: QueuePanelPosition;
  readonly embedMetadata: boolean;
  readonly duplicatePolicy: DuplicatePolicy;
  readonly normalizeAudio: boolean;
  readonly hasSeenLegalNotice: boolean;
};

export const MAX_CONCURRENT_DOWNLOADS_HARD_CAP = 6;

export const SEARCH_RESULTS_COUNT_HARD_CAP = 100;

export const DEFAULT_SETTINGS: Defaults = {
  language: "system",
  defaultAudioFormat: "mp3",
  defaultAudioBitrateKbps: "max",
  defaultAudioQualityMode: "vbr",
  downloadFolder: "",
  maxConcurrentDownloads: 3,
  searchResultsCount: 30,
  queuePanelPosition: "bottom",
  embedMetadata: true,
  duplicatePolicy: "rename",
  normalizeAudio: false,
  hasSeenLegalNotice: false,
};
