import { describe, expect, it } from "bun:test";

import { parseCliArgs } from "@/cli/index";

describe("parseCliArgs", () => {
  it("launches TUI when no arguments are given", () => {
    expect(parseCliArgs([])).toEqual({ kind: "tui" });
  });

  it("handles --version and --help flags", () => {
    expect(parseCliArgs(["--version"])).toEqual({ kind: "version" });
    expect(parseCliArgs(["-v"])).toEqual({ kind: "version" });
    expect(parseCliArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseCliArgs(["-h"])).toEqual({ kind: "help" });
  });

  it("parses a headless quick-download invocation with options", () => {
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

  it("rejects invalid format or bitrate values", () => {
    expect(parseCliArgs(["https://youtu.be/abc", "--format", "ogg"]).kind).toBe("error");
    expect(parseCliArgs(["https://youtu.be/abc", "--bitrate", "0"]).kind).toBe("error");
    expect(parseCliArgs(["--format", "mp3"]).kind).toBe("error");
  });
});
