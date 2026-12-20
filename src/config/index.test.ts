import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import * as v from "valibot";

import {
  DEFAULT_SETTINGS,
  MAX_CONCURRENT_DOWNLOADS_HARD_CAP,
  SEARCH_RESULTS_COUNT_HARD_CAP,
} from "@/domain/config";
import { defaultDownloadsFolder } from "@/filesystem/index";
import { configFilePath, defaultsSchema, loadDefaults, saveDefaults } from "@/config/index";

const schema = defaultsSchema(defaultDownloadsFolder());

describe("defaultsSchema", () => {
  it("GIVEN a valid full config object WHEN parsing defaultsSchema THEN preserves every field", () => {
    const input = { ...DEFAULT_SETTINGS, downloadFolder: defaultDownloadsFolder() };
    expect(v.parse(schema, input)).toEqual(input);
  });

  it("GIVEN an empty object WHEN parsing defaultsSchema THEN fills every field with defaults", () => {
    const result = v.parse(schema, {});
    expect(result.defaultAudioFormat).toBe(DEFAULT_SETTINGS.defaultAudioFormat);
    expect(result.downloadFolder).toBe(defaultDownloadsFolder());
    expect(result.maxConcurrentDownloads).toBe(DEFAULT_SETTINGS.maxConcurrentDownloads);
  });

  it("GIVEN an empty downloadFolder WHEN parsing defaultsSchema THEN falls back to the real downloads folder", () => {
    expect(v.parse(schema, { downloadFolder: "" }).downloadFolder).toBe(defaultDownloadsFolder());
  });

  it("GIVEN a non-empty downloadFolder WHEN parsing defaultsSchema THEN keeps it as-is", () => {
    expect(v.parse(schema, { downloadFolder: "/custom/path" }).downloadFolder).toBe("/custom/path");
  });

  describe("language", () => {
    it("GIVEN valid languages WHEN parsing defaultsSchema THEN accepts them", () => {
      expect(v.parse(schema, { language: "en" }).language).toBe("en");
      expect(v.parse(schema, { language: "es" }).language).toBe("es");
      expect(v.parse(schema, { language: "system" }).language).toBe("system");
    });

    it("GIVEN invalid languages WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { language: "fr" }).language).toBe(DEFAULT_SETTINGS.language);
      expect(v.parse(schema, { language: null }).language).toBe(DEFAULT_SETTINGS.language);
    });
  });

  describe("defaultAudioFormat", () => {
    it("GIVEN valid audio formats WHEN parsing defaultsSchema THEN accepts them", () => {
      for (const format of ["aac", "flac", "mp3", "opus", "wav"] as const) {
        expect(v.parse(schema, { defaultAudioFormat: format }).defaultAudioFormat).toBe(format);
      }
    });

    it("GIVEN invalid audio formats WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { defaultAudioFormat: "invalid" }).defaultAudioFormat).toBe(
        DEFAULT_SETTINGS.defaultAudioFormat,
      );
      expect(v.parse(schema, { defaultAudioFormat: 123 }).defaultAudioFormat).toBe(
        DEFAULT_SETTINGS.defaultAudioFormat,
      );
    });
  });

  describe("defaultAudioBitrateKbps", () => {
    it("GIVEN max bitrate WHEN parsing defaultsSchema THEN accepts max", () => {
      expect(v.parse(schema, { defaultAudioBitrateKbps: "max" }).defaultAudioBitrateKbps).toBe(
        "max",
      );
    });

    it("GIVEN positive integer bitrates WHEN parsing defaultsSchema THEN accepts them", () => {
      expect(v.parse(schema, { defaultAudioBitrateKbps: 320 }).defaultAudioBitrateKbps).toBe(320);
      expect(v.parse(schema, { defaultAudioBitrateKbps: 1 }).defaultAudioBitrateKbps).toBe(1);
    });

    it("GIVEN invalid bitrates WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { defaultAudioBitrateKbps: 0 }).defaultAudioBitrateKbps).toBe(
        DEFAULT_SETTINGS.defaultAudioBitrateKbps,
      );
      expect(v.parse(schema, { defaultAudioBitrateKbps: -100 }).defaultAudioBitrateKbps).toBe(
        DEFAULT_SETTINGS.defaultAudioBitrateKbps,
      );
      expect(v.parse(schema, { defaultAudioBitrateKbps: 3.14 }).defaultAudioBitrateKbps).toBe(
        DEFAULT_SETTINGS.defaultAudioBitrateKbps,
      );
      expect(v.parse(schema, { defaultAudioBitrateKbps: "320" }).defaultAudioBitrateKbps).toBe(
        DEFAULT_SETTINGS.defaultAudioBitrateKbps,
      );
    });
  });

  describe("defaultAudioQualityMode", () => {
    it("GIVEN valid quality modes WHEN parsing defaultsSchema THEN accepts them", () => {
      expect(v.parse(schema, { defaultAudioQualityMode: "cbr" }).defaultAudioQualityMode).toBe(
        "cbr",
      );
      expect(v.parse(schema, { defaultAudioQualityMode: "vbr" }).defaultAudioQualityMode).toBe(
        "vbr",
      );
    });

    it("GIVEN invalid quality modes WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { defaultAudioQualityMode: "abr" }).defaultAudioQualityMode).toBe(
        DEFAULT_SETTINGS.defaultAudioQualityMode,
      );
      expect(v.parse(schema, { defaultAudioQualityMode: 1 }).defaultAudioQualityMode).toBe(
        DEFAULT_SETTINGS.defaultAudioQualityMode,
      );
    });
  });

  describe("maxConcurrentDownloads", () => {
    it("GIVEN in-range values WHEN parsing defaultsSchema THEN accepts them", () => {
      expect(v.parse(schema, { maxConcurrentDownloads: 1 }).maxConcurrentDownloads).toBe(1);
      expect(v.parse(schema, { maxConcurrentDownloads: 3 }).maxConcurrentDownloads).toBe(3);
      expect(
        v.parse(schema, { maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS_HARD_CAP })
          .maxConcurrentDownloads,
      ).toBe(MAX_CONCURRENT_DOWNLOADS_HARD_CAP);
    });

    it("GIVEN out-of-range values WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { maxConcurrentDownloads: 0 }).maxConcurrentDownloads).toBe(
        DEFAULT_SETTINGS.maxConcurrentDownloads,
      );
      expect(v.parse(schema, { maxConcurrentDownloads: -1 }).maxConcurrentDownloads).toBe(
        DEFAULT_SETTINGS.maxConcurrentDownloads,
      );
      expect(
        v.parse(schema, { maxConcurrentDownloads: MAX_CONCURRENT_DOWNLOADS_HARD_CAP + 1 })
          .maxConcurrentDownloads,
      ).toBe(DEFAULT_SETTINGS.maxConcurrentDownloads);
      expect(v.parse(schema, { maxConcurrentDownloads: 3.5 }).maxConcurrentDownloads).toBe(
        DEFAULT_SETTINGS.maxConcurrentDownloads,
      );
    });
  });

  describe("searchResultsCount", () => {
    it("GIVEN in-range values WHEN parsing defaultsSchema THEN accepts them", () => {
      expect(v.parse(schema, { searchResultsCount: 1 }).searchResultsCount).toBe(1);
      expect(v.parse(schema, { searchResultsCount: 15 }).searchResultsCount).toBe(15);
      expect(
        v.parse(schema, { searchResultsCount: SEARCH_RESULTS_COUNT_HARD_CAP }).searchResultsCount,
      ).toBe(SEARCH_RESULTS_COUNT_HARD_CAP);
    });

    it("GIVEN out-of-range values WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { searchResultsCount: 0 }).searchResultsCount).toBe(
        DEFAULT_SETTINGS.searchResultsCount,
      );
      expect(v.parse(schema, { searchResultsCount: -10 }).searchResultsCount).toBe(
        DEFAULT_SETTINGS.searchResultsCount,
      );
      expect(
        v.parse(schema, { searchResultsCount: SEARCH_RESULTS_COUNT_HARD_CAP + 1 })
          .searchResultsCount,
      ).toBe(DEFAULT_SETTINGS.searchResultsCount);
    });
  });

  describe("queuePanelPosition", () => {
    it("GIVEN valid panel positions WHEN parsing defaultsSchema THEN accepts them", () => {
      for (const pos of ["bottom", "left", "right", "top"] as const) {
        expect(v.parse(schema, { queuePanelPosition: pos }).queuePanelPosition).toBe(pos);
      }
    });

    it("GIVEN invalid panel positions WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { queuePanelPosition: "center" }).queuePanelPosition).toBe(
        DEFAULT_SETTINGS.queuePanelPosition,
      );
      expect(v.parse(schema, { queuePanelPosition: 0 }).queuePanelPosition).toBe(
        DEFAULT_SETTINGS.queuePanelPosition,
      );
    });
  });

  describe("embedMetadata", () => {
    it("GIVEN boolean embedMetadata WHEN parsing defaultsSchema THEN accepts it", () => {
      expect(v.parse(schema, { embedMetadata: true }).embedMetadata).toBe(true);
      expect(v.parse(schema, { embedMetadata: false }).embedMetadata).toBe(false);
    });

    it("GIVEN non-boolean embedMetadata WHEN parsing defaultsSchema THEN falls back to default", () => {
      expect(v.parse(schema, { embedMetadata: "true" }).embedMetadata).toBe(
        DEFAULT_SETTINGS.embedMetadata,
      );
      expect(v.parse(schema, { embedMetadata: 1 }).embedMetadata).toBe(
        DEFAULT_SETTINGS.embedMetadata,
      );
      expect(v.parse(schema, { embedMetadata: null }).embedMetadata).toBe(
        DEFAULT_SETTINGS.embedMetadata,
      );
    });
  });

  it("GIVEN mixed valid and invalid fields WHEN parsing defaultsSchema THEN falls back per field", () => {
    const input = {
      defaultAudioFormat: "invalid-format", // invalid
      maxConcurrentDownloads: 2, // valid
      searchResultsCount: 999_999, // invalid (out of range)
      downloadFolder: "/home/user", // valid
    };

    const result = v.parse(schema, input);

    expect(result.defaultAudioFormat).toBe(DEFAULT_SETTINGS.defaultAudioFormat);
    expect(result.maxConcurrentDownloads).toBe(2);
    expect(result.searchResultsCount).toBe(DEFAULT_SETTINGS.searchResultsCount);
    expect(result.downloadFolder).toBe("/home/user");
  });

  it("GIVEN non-object input WHEN parsing defaultsSchema THEN falls back to full defaults", () => {
    for (const garbage of [null, "not an object", 42, [1, 2, 3]]) {
      expect(v.parse(schema, garbage).downloadFolder).toBe(defaultDownloadsFolder());
    }
  });
});

describe("configFilePath", () => {
  it("GIVEN default platform env WHEN calling configFilePath THEN returns path under yt-downloader-tui/config.json", () => {
    const filePath = configFilePath();
    expect(filePath).toContain("yt-downloader-tui");
    expect(filePath.endsWith("config.json")).toBe(true);
  });

  it("GIVEN APPDATA on Windows WHEN calling configFilePath THEN uses APPDATA", () => {
    if (process.platform !== "win32") return;
    expect(configFilePath().startsWith(process.env["APPDATA"] ?? "")).toBe(true);
  });

  it("GIVEN non-Windows without XDG_CONFIG_HOME WHEN calling configFilePath THEN falls back to home config folder", () => {
    if (process.platform === "win32") return;
    const expectedRoot = process.env["XDG_CONFIG_HOME"] ?? path.join(os.homedir(), ".config");
    expect(configFilePath().startsWith(expectedRoot)).toBe(true);
  });
});

describe("loadDefaults and saveDefaults", () => {
  let tempConfigPath: string;

  afterEach(async () => {
    await fs.rm(path.dirname(tempConfigPath), { recursive: true, force: true });
  });

  it("GIVEN no existing config file WHEN calling loadDefaults THEN returns defaults", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-downloader-config-test-"));
    tempConfigPath = path.join(tempDir, "config.json");

    const result = await loadDefaults(tempConfigPath);
    expect(result.downloadFolder).toBe(defaultDownloadsFolder());
  });

  it("GIVEN a partial update WHEN calling saveDefaults THEN creates parent dir and persists it", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-downloader-config-test-"));
    tempConfigPath = path.join(tempDir, "nested", "config.json");

    await saveDefaults({ maxConcurrentDownloads: 5 }, tempConfigPath);
    const result = await loadDefaults(tempConfigPath);

    expect(result.maxConcurrentDownloads).toBe(5);
  });

  it("GIVEN previously saved defaults WHEN saving a partial update THEN merges on top", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-downloader-config-test-"));
    tempConfigPath = path.join(tempDir, "config.json");

    await saveDefaults({ maxConcurrentDownloads: 5 }, tempConfigPath);
    await saveDefaults({ defaultAudioBitrateKbps: 192 }, tempConfigPath);
    const result = await loadDefaults(tempConfigPath);

    expect(result.maxConcurrentDownloads).toBe(5);
    expect(result.defaultAudioBitrateKbps).toBe(192);
  });

  it("GIVEN an out-of-range value WHEN calling saveDefaults THEN re-validates before persisting", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-downloader-config-test-"));
    tempConfigPath = path.join(tempDir, "config.json");

    await saveDefaults({ maxConcurrentDownloads: 999_999 }, tempConfigPath);
    const result = await loadDefaults(tempConfigPath);

    expect(result.maxConcurrentDownloads).toBe(DEFAULT_SETTINGS.maxConcurrentDownloads);
  });
});
