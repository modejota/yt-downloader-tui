import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

import {
  defaultDownloadsFolder,
  sanitizeFilename,
  resolveDownloadDirectory,
  resolveDestination,
  ensureWritable,
  checkDiskSpaceFor,
} from "@/filesystem/index";
import { DomainError } from "@/errors/domain-error";

describe("filesystem module", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-dl-test-"));
  });

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  describe("defaultDownloadsFolder", () => {
    it("GIVEN any OS WHEN resolving defaultDownloadsFolder THEN returns a path under the home directory", () => {
      const result = defaultDownloadsFolder();
      expect(result).toContain(os.homedir());
      expect(result).toContain("Downloads");
    });
  });

  describe("sanitizeFilename", () => {
    it("GIVEN Windows-invalid characters WHEN sanitizing filename THEN strips them", () => {
      expect(sanitizeFilename("video<name>.mp4")).toBe("videoname.mp4");
      expect(sanitizeFilename('file"name.mp4')).toBe("filename.mp4");
      expect(sanitizeFilename("file:name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file|name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file/name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file\\name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file?name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file*name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file>name.mp4")).toBe("filename.mp4");
    });

    it("GIVEN ASCII control characters WHEN sanitizing filename THEN strips them", () => {
      expect(sanitizeFilename("file\x00name.mp4")).toBe("filename.mp4");
      expect(sanitizeFilename("file\x1fname.mp4")).toBe("filename.mp4");
    });

    it("GIVEN trailing dots WHEN sanitizing filename THEN trims them", () => {
      expect(sanitizeFilename("filename...")).toBe("filename");
      expect(sanitizeFilename("filename.mp4...")).toBe("filename.mp4");
    });

    it("GIVEN trailing spaces WHEN sanitizing filename THEN trims them", () => {
      expect(sanitizeFilename("filename   ")).toBe("filename");
      expect(sanitizeFilename("filename.mp4   ")).toBe("filename.mp4");
    });

    it("GIVEN repeated whitespace WHEN sanitizing filename THEN collapses it to single spaces", () => {
      expect(sanitizeFilename("file    name.mp4")).toBe("file name.mp4");
      expect(sanitizeFilename("file\t\nname.mp4")).toBe("file name.mp4");
    });

    it("GIVEN an overly long name WHEN sanitizing filename THEN caps it to 150 characters", () => {
      const longName = "a".repeat(200) + ".mp4";
      const result = sanitizeFilename(longName);
      expect(result.length).toBeLessThanOrEqual(150);
    });

    it("GIVEN empty or all-invalid input WHEN sanitizing filename THEN falls back to video", () => {
      expect(sanitizeFilename("")).toBe("video");
      expect(sanitizeFilename("   ")).toBe("video");
      expect(sanitizeFilename("...")).toBe("video");
      expect(sanitizeFilename("<>:|?*")).toBe("video");
    });

    it("GIVEN mixed invalid characters and spacing WHEN sanitizing filename THEN normalizes cleanly", () => {
      const result = sanitizeFilename("  file<>name:test.mp4  ");
      expect(result).toBe("filenametest.mp4");
    });
  });

  describe("resolveDownloadDirectory", () => {
    it("GIVEN no playlist title WHEN resolving download directory THEN creates and returns the base folder", async () => {
      const result = await resolveDownloadDirectory(tempDir, undefined);
      expect(result).toBe(tempDir);
      const stat = await fs.stat(tempDir);
      expect(stat.isDirectory()).toBe(true);
    });

    it("GIVEN a playlist title WHEN resolving download directory THEN creates a sanitized subfolder", async () => {
      const playlistTitle = "My <Playlist> Name: 2024";
      const result = await resolveDownloadDirectory(tempDir, playlistTitle);
      expect(result).toContain("My Playlist Name 2024");
      const stat = await fs.stat(result);
      expect(stat.isDirectory()).toBe(true);
    });

    it("GIVEN an existing directory WHEN resolving download directory THEN succeeds without error", async () => {
      // Directory already exists from beforeEach
      const result = await resolveDownloadDirectory(tempDir, undefined);
      expect(result).toBe(tempDir);
    });

    it("GIVEN missing parent folders WHEN resolving download directory THEN creates them recursively", async () => {
      const nested = path.join(tempDir, "sub", "nested");
      const result = await resolveDownloadDirectory(nested, undefined);
      expect(result).toBe(nested);
      const stat = await fs.stat(nested);
      expect(stat.isDirectory()).toBe(true);
    });
  });

  describe("resolveDestination", () => {
    it("GIVEN no existing file WHEN resolving destination THEN returns the base filename", async () => {
      const result = await resolveDestination(tempDir, "video", "mp4");
      expect(result.directoryPath).toBe(tempDir);
      expect(result.fileName).toBe("video.mp4");
    });

    it("GIVEN unsafe characters in title WHEN resolving destination THEN sanitizes the filename", async () => {
      const result = await resolveDestination(tempDir, "my<video>name.txt", "mp4");
      expect(result.fileName).toBe("myvideoname.txt.mp4");
    });

    it("GIVEN an existing file WHEN resolving destination THEN appends a numeric suffix", async () => {
      // Create first file
      const firstPath = path.join(tempDir, "video.mp4");
      await fs.writeFile(firstPath, "");

      // Resolve destination for same name
      const result = await resolveDestination(tempDir, "video", "mp4");
      expect(result.fileName).toBe("video (2).mp4");
    });

    it("GIVEN multiple colliding files WHEN resolving destination THEN increments the numeric suffix", async () => {
      // Create first two files
      await fs.writeFile(path.join(tempDir, "video.mp4"), "");
      await fs.writeFile(path.join(tempDir, "video (2).mp4"), "");

      // Resolve destination
      const result = await resolveDestination(tempDir, "video", "mp4");
      expect(result.fileName).toBe("video (3).mp4");
    });

    it("GIVEN gaps in numeric suffixes WHEN resolving destination THEN picks the first free number", async () => {
      // Create files with gap: video.mp4 and video (3).mp4
      await fs.writeFile(path.join(tempDir, "video.mp4"), "");
      await fs.writeFile(path.join(tempDir, "video (3).mp4"), "");

      // Resolve destination
      const result = await resolveDestination(tempDir, "video", "mp4");
      expect(result.fileName).toBe("video (2).mp4");
    });

    it("GIVEN a directory path WHEN resolving destination THEN preserves directoryPath", async () => {
      const result = await resolveDestination(tempDir, "test", "txt");
      expect(result.directoryPath).toBe(tempDir);
    });
  });

  describe("ensureWritable", () => {
    it("GIVEN a missing directory WHEN ensuring writable THEN creates it", async () => {
      const newDir = path.join(tempDir, "newdir");
      await ensureWritable(newDir);
      const stat = await fs.stat(newDir);
      expect(stat.isDirectory()).toBe(true);
    });

    it("GIVEN an existing writable directory WHEN ensuring writable THEN succeeds", async () => {
      await expect(ensureWritable(tempDir)).resolves.toBeUndefined();
    });

    it("GIVEN a file path instead of a directory WHEN ensuring writable THEN rejects with filesystem-permission", async () => {
      const filePath = path.join(tempDir, "not-a-directory");
      await fs.writeFile(filePath, "");

      await expect(ensureWritable(filePath)).rejects.toMatchObject({
        kind: "filesystem-permission",
        context: { path: filePath },
      });
    });

    it("GIVEN a writable directory WHEN ensuring writable THEN leaves no probe file behind", async () => {
      const dir = path.join(tempDir, "probe");
      await ensureWritable(dir);
      const entries = await fs.readdir(dir);
      expect(entries).toEqual([]);
    });
  });

  describe("checkDiskSpaceFor", () => {
    it("GIVEN enough free disk space WHEN checking disk space THEN resolves cleanly", async () => {
      // Ask for 1 byte - should always pass on any real system
      await expect(checkDiskSpaceFor(tempDir, 1)).resolves.toBeUndefined();
    });

    it("GIVEN insufficient free disk space WHEN checking disk space THEN throws disk-space DomainError", async () => {
      // Ask for an absurdly large amount (more than 1 exabyte)
      const result = checkDiskSpaceFor(tempDir, Number.MAX_SAFE_INTEGER);

      await expect(result).rejects.toBeInstanceOf(DomainError);
      await expect(result).rejects.toMatchObject({
        kind: "disk-space",
        context: { path: tempDir },
      });
    });
  });
});
