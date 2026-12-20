import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import * as v from "valibot";

import {
  DEFAULT_SETTINGS,
  DUPLICATE_POLICIES,
  LANGUAGES,
  MAX_CONCURRENT_DOWNLOADS_HARD_CAP,
  QUEUE_PANEL_POSITIONS,
  SEARCH_RESULTS_COUNT_HARD_CAP,
  type Defaults,
} from "@/domain/config";
import { AUDIO_FORMATS, AUDIO_QUALITY_MODES } from "@/domain/media";
import { defaultDownloadsFolder } from "@/filesystem/index";

const positiveIntegerOrMax = v.union([
  v.literal("max"),
  v.pipe(v.number(), v.integer(), v.minValue(1)),
]);

export function defaultsSchema(downloadFolderFallback: string) {
  const fieldsSchema = v.object({
    language: v.fallback(v.picklist(LANGUAGES), DEFAULT_SETTINGS.language),
    defaultAudioFormat: v.fallback(v.picklist(AUDIO_FORMATS), DEFAULT_SETTINGS.defaultAudioFormat),
    defaultAudioBitrateKbps: v.fallback(
      positiveIntegerOrMax,
      DEFAULT_SETTINGS.defaultAudioBitrateKbps,
    ),
    defaultAudioQualityMode: v.fallback(
      v.picklist(AUDIO_QUALITY_MODES),
      DEFAULT_SETTINGS.defaultAudioQualityMode,
    ),
    downloadFolder: v.fallback(v.pipe(v.string(), v.minLength(1)), downloadFolderFallback),
    maxConcurrentDownloads: v.fallback(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_CONCURRENT_DOWNLOADS_HARD_CAP)),
      DEFAULT_SETTINGS.maxConcurrentDownloads,
    ),
    searchResultsCount: v.fallback(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(SEARCH_RESULTS_COUNT_HARD_CAP)),
      DEFAULT_SETTINGS.searchResultsCount,
    ),
    queuePanelPosition: v.fallback(
      v.picklist(QUEUE_PANEL_POSITIONS),
      DEFAULT_SETTINGS.queuePanelPosition,
    ),
    embedMetadata: v.fallback(v.boolean(), DEFAULT_SETTINGS.embedMetadata),
    duplicatePolicy: v.fallback(v.picklist(DUPLICATE_POLICIES), DEFAULT_SETTINGS.duplicatePolicy),
    normalizeAudio: v.fallback(v.boolean(), DEFAULT_SETTINGS.normalizeAudio),
    hasSeenLegalNotice: v.fallback(v.boolean(), DEFAULT_SETTINGS.hasSeenLegalNotice),
  });

  return v.fallback(fieldsSchema, {
    ...DEFAULT_SETTINGS,
    downloadFolder: downloadFolderFallback,
  }) satisfies v.GenericSchema<unknown, Defaults>;
}

export function configFilePath(): string {
  if (process.platform === "win32") {
    const appData = process.env["APPDATA"] ?? path.join(os.homedir(), "AppData", "Roaming");

    return path.join(appData, "yt-downloader-tui", "config.json");
  }

  const xdgConfigHome = process.env["XDG_CONFIG_HOME"] ?? path.join(os.homedir(), ".config");

  return path.join(xdgConfigHome, "yt-downloader-tui", "config.json");
}

export function loadDefaultsSync(configPath: string = configFilePath()): Defaults {
  const schema = defaultsSchema(defaultDownloadsFolder());

  try {
    const text = fsSync.readFileSync(configPath, "utf-8");

    return v.parse(schema, JSON.parse(text));
  } catch {
    return v.parse(schema, {});
  }
}

export async function loadDefaults(configPath: string = configFilePath()): Promise<Defaults> {
  const schema = defaultsSchema(defaultDownloadsFolder());

  try {
    const text = await fs.readFile(configPath, "utf-8");

    return v.parse(schema, JSON.parse(text));
  } catch {
    return v.parse(schema, {});
  }
}

export async function saveDefaults(
  partial: Partial<Defaults>,
  configPath: string = configFilePath(),
): Promise<Defaults> {
  const current = await loadDefaults(configPath);
  const merged = { ...current, ...partial };
  const validated = v.parse(defaultsSchema(defaultDownloadsFolder()), merged);

  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, JSON.stringify(validated, null, 2));

  return validated;
}
