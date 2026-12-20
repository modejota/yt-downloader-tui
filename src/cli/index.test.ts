import { describe, expect, it } from "bun:test";

import { parseCliArgs } from "@/cli/index";

describe("parseCliArgs", () => {
  it("GIVEN no CLI arguments WHEN parsing args THEN launches the interactive TUI", () => {
    expect(parseCliArgs([])).toEqual({ kind: "tui" });
  });

  it("GIVEN --version or --help WHEN parsing args THEN returns version or help command", () => {
    expect(parseCliArgs(["--version"])).toEqual({ kind: "version" });
    expect(parseCliArgs(["-v"])).toEqual({ kind: "version" });
    expect(parseCliArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseCliArgs(["-h"])).toEqual({ kind: "help" });
  });

  it("GIVEN a URL and options WHEN parsing args THEN returns a headless download command", () => {
    expect(
      parseCliArgs([
        "https://youtu.be/abc123",
        "--format",
        "flac",
        "--out",
        "/music",
        "--duplicates",
        "skip",
        "--normalize",
        "--no-metadata",
      ]),
    ).toEqual({
      kind: "download",
      url: "https://youtu.be/abc123",
      format: "flac",
      bitrate: undefined,
      mode: undefined,
      outDir: "/music",
      duplicates: "skip",
      normalize: true,
      noMetadata: true,
    });
  });

  it("GIVEN invalid format, bitrate, or missing URL WHEN parsing args THEN returns an error", () => {
    expect(parseCliArgs(["https://youtu.be/abc", "--format", "ogg"]).kind).toBe("error");
    expect(parseCliArgs(["https://youtu.be/abc", "--bitrate", "0"]).kind).toBe("error");
    expect(parseCliArgs(["--format", "mp3"]).kind).toBe("error");
  });
});
