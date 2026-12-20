import { describe, expect, it } from "bun:test";

import {
  checkForUpdate,
  compareSemver,
  parseSemver,
  parseSha256Sums,
  targetAssetName,
} from "@/updater/index";

describe("updater helpers", () => {
  it("GIVEN semver strings WHEN parsing and comparing THEN orders versions with or without leading v", () => {
    expect(parseSemver("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseSemver("1.2.3")).toEqual([1, 2, 3]);
    expect(parseSemver("invalid")).toBeUndefined();

    expect(compareSemver("1.2.0", "1.1.9")).toBeGreaterThan(0);
    expect(compareSemver("v2.0.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0", "1.0.0")).toBe(0);
    expect(compareSemver("1.0.0", "1.0.1")).toBeLessThan(0);
  });

  it("GIVEN platform and architecture WHEN resolving asset name THEN maps to the expected release filename", () => {
    expect(targetAssetName("1.2.0", "win32", "x64")).toBe(
      "yt-downloader-tui-v1.2.0-windows-x64.exe",
    );
    expect(targetAssetName("v1.2.0", "linux", "x64")).toBe(
      "yt-downloader-tui-v1.2.0-linux-x64.tar.gz",
    );
    expect(targetAssetName("1.2.0", "darwin", "arm64")).toBe(
      "yt-downloader-tui-v1.2.0-darwin-arm64.tar.gz",
    );
    expect(targetAssetName("1.2.0", "freebsd", "x64")).toBeUndefined();
  });

  it("GIVEN SHA256SUMS.txt content WHEN parsing THEN extracts valid filename-to-hash pairs", () => {
    const hash = "a".repeat(64);

    const sums = parseSha256Sums(
      `${hash}  ./yt-downloader-tui-v1.2.0-windows-x64.exe\nnot-a-valid-line\n`,
    );

    expect(sums.get("yt-downloader-tui-v1.2.0-windows-x64.exe")).toBe(hash);
    expect(sums.size).toBe(1);
  });

  it("GIVEN a newer GitHub release WHEN checking for updates THEN returns an available update", async () => {
    const expectedAsset = targetAssetName("2.0.0");

    if (expectedAsset === undefined) return;

    const fakeFetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            tag_name: "v2.0.0",
            assets: [
              {
                name: expectedAsset,
                browser_download_url: `https://example.test/${expectedAsset}`,
              },
              {
                name: "SHA256SUMS.txt",
                browser_download_url: "https://example.test/SHA256SUMS.txt",
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const result = await checkForUpdate({ currentVersion: "1.0.0", fetchImpl: fakeFetch });
    expect(result).toEqual({
      kind: "available",
      currentVersion: "1.0.0",
      latestVersion: "2.0.0",
      assetName: expectedAsset,
      downloadUrl: `https://example.test/${expectedAsset}`,
      checksumsUrl: "https://example.test/SHA256SUMS.txt",
    });
  });

  it("GIVEN a matching GitHub release WHEN checking for updates THEN reports up-to-date", async () => {
    const fakeFetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ tag_name: "v1.0.0", assets: [] }), { status: 200 }),
      );

    const result = await checkForUpdate({ currentVersion: "1.0.0", fetchImpl: fakeFetch });
    expect(result).toEqual({ kind: "up-to-date", currentVersion: "1.0.0" });
  });
});
