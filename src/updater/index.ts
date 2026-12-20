import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import * as v from "valibot";

import pkg from "../../package.json";

export const APP_VERSION: string = pkg.version;

const GITHUB_REPO = "modejota/yt-downloader-tui";

const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

const CHECK_TIMEOUT_MS = 10_000;

export type AvailableUpdate = {
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly assetName: string;
  readonly downloadUrl: string;
  readonly checksumsUrl: string | undefined;
};

export type UpdateCheckResult =
  | { readonly kind: "up-to-date"; readonly currentVersion: string }
  | ({ readonly kind: "available" } & AvailableUpdate)
  | { readonly kind: "error"; readonly message: string };

export type InstallUpdateResult =
  | { readonly ok: true; readonly version: string }
  | { readonly ok: false; readonly reason: "dev-mode" | "failed"; readonly message: string };

const githubReleaseSchema = v.object({
  tag_name: v.string(),
  assets: v.array(
    v.object({
      name: v.string(),
      browser_download_url: v.string(),
    }),
  ),
});

export type UpdateFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export function compareSemver(a: string, b: string): number {
  return Bun.semver.order(a.trim().replace(/^v/u, ""), b.trim().replace(/^v/u, ""));
}

export function targetAssetNames(
  version: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): readonly string[] {
  const clean = version.replace(/^v/u, "");

  if (platform === "win32" && arch === "x64") {
    return [
      `yt-downloader-tui-v${clean}-windows-x64.exe.zst`,
      `yt-downloader-tui-v${clean}-windows-x64.exe`,
    ];
  }

  if (platform === "linux" && (arch === "x64" || arch === "arm64")) {
    return [`yt-downloader-tui-v${clean}-linux-${arch}.tar.gz`];
  }

  if (platform === "darwin" && (arch === "x64" || arch === "arm64")) {
    return [`yt-downloader-tui-v${clean}-darwin-${arch}.tar.gz`];
  }

  return [];
}

export function targetAssetName(
  version: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | undefined {
  return targetAssetNames(version, platform, arch).at(-1);
}

export function parseSha256Sums(text: string): ReadonlyMap<string, string> {
  const sums = new Map<string, string>();

  for (const line of text.split(/\r?\n/u)) {
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/u.exec(line.trim());

    if (match?.[1] !== undefined && match[2] !== undefined) {
      sums.set(path.basename(match[2].trim()), match[1].toLowerCase());
    }
  }

  return sums;
}

/** True when running from a `bun build --compile` standalone executable rather than `bun src/index.tsx`. */
export function isCompiledBinary(): boolean {
  const main = Bun.main;

  return main.startsWith("/$bunfs/") || main.includes("~BUN");
}

export async function cleanupOldBinary(): Promise<void> {
  if (!isCompiledBinary() || process.platform !== "win32") return;
  await fs.rm(`${process.execPath}.old`, { force: true }).catch(() => undefined);
}

export async function checkForUpdate(
  options: {
    readonly currentVersion?: string;
    readonly signal?: AbortSignal;
    readonly fetchImpl?: UpdateFetcher;
  } = {},
): Promise<UpdateCheckResult> {
  const currentVersion = options.currentVersion ?? APP_VERSION;
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetchFn(LATEST_RELEASE_API, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `yt-downloader-tui/${currentVersion}`,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return { kind: "error", message: `GitHub API returned HTTP ${response.status}` };
    }

    const release = v.parse(githubReleaseSchema, await response.json());
    const latestVersion = release.tag_name.replace(/^v/u, "");

    if (compareSemver(latestVersion, currentVersion) <= 0) {
      return { kind: "up-to-date", currentVersion };
    }

    const expectedAssets = targetAssetNames(latestVersion);

    if (expectedAssets.length === 0) {
      return { kind: "error", message: `No release asset for ${process.platform}-${process.arch}` };
    }

    const asset = expectedAssets
      .map((name) => release.assets.find((item) => item.name === name))
      .find((found) => found !== undefined);

    if (asset === undefined) {
      return {
        kind: "error",
        message: `Release v${latestVersion} is missing ${expectedAssets[0]}`,
      };
    }

    const checksums = release.assets.find((item) => item.name === "SHA256SUMS.txt");

    return {
      kind: "available",
      currentVersion,
      latestVersion,
      assetName: asset.name,
      downloadUrl: asset.browser_download_url,
      checksumsUrl: checksums?.browser_download_url,
    };
  } catch (cause) {
    return {
      kind: "error",
      message: cause instanceof Error ? cause.message : "Could not check for updates.",
    };
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

async function verifyChecksum(
  bytes: Uint8Array,
  assetName: string,
  checksumsUrl: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(checksumsUrl, { signal });

  if (!response.ok) return;
  const sums = parseSha256Sums(await response.text());
  const expected = sums.get(assetName);

  if (expected === undefined) return;

  const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").toLowerCase();

  if (actual !== expected) {
    throw new Error(`Checksum mismatch for ${assetName}`);
  }
}

export async function installUpdate(
  update: AvailableUpdate,
  signal?: AbortSignal,
): Promise<InstallUpdateResult> {
  if (!isCompiledBinary()) {
    return { ok: false, reason: "dev-mode", message: "Not running from a compiled binary." };
  }

  const execPath = process.execPath;
  const execDir = path.dirname(execPath);
  const stagingPath = path.join(execDir, `.yt-downloader-tui-update-${process.pid}`);

  try {
    const response = await fetch(update.downloadUrl, { signal });

    if (!response.ok) {
      return {
        ok: false,
        reason: "failed",
        message: `Download failed with HTTP ${response.status}.`,
      };
    }

    const bytes = new Uint8Array(await response.arrayBuffer());

    if (update.checksumsUrl !== undefined) {
      await verifyChecksum(bytes, update.assetName, update.checksumsUrl, signal);
    }

    if (process.platform === "win32") {
      const exeBytes = update.assetName.endsWith(".zst") ? Bun.zstdDecompressSync(bytes) : bytes;
      const stagedExe = `${stagingPath}.exe`;
      const backupExe = `${execPath}.old`;
      await fs.writeFile(stagedExe, exeBytes);
      await fs.rm(backupExe, { force: true }).catch(() => undefined);
      // Windows permits renaming a running .exe; the new binary takes its place immediately.
      await fs.rename(execPath, backupExe);

      try {
        await fs.rename(stagedExe, execPath);
      } catch (swapError) {
        await fs.rename(backupExe, execPath).catch(() => undefined);
        throw swapError;
      }

      return { ok: true, version: update.latestVersion };
    }

    // Linux / macOS: extract the single binary from the .tar.gz archive, then atomically replace.
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-dl-update-"));

    try {
      const archivePath = path.join(tempDir, update.assetName);
      await fs.writeFile(archivePath, bytes);
      const extract = Bun.spawnSync(["tar", "-xzf", archivePath, "-C", tempDir]);

      if (extract.exitCode !== 0) {
        throw new Error(`tar exited with code ${extract.exitCode}`);
      }

      const extractedBin = path.join(tempDir, "yt-downloader-tui");
      await fs.chmod(extractedBin, 0o755);
      await fs.copyFile(extractedBin, stagingPath);
      await fs.chmod(stagingPath, 0o755);
      await fs.rename(stagingPath, execPath);

      return { ok: true, version: update.latestVersion };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  } catch (cause) {
    await fs.rm(stagingPath, { force: true }).catch(() => undefined);
    await fs.rm(`${stagingPath}.exe`, { force: true }).catch(() => undefined);

    return {
      ok: false,
      reason: "failed",
      message: cause instanceof Error ? cause.message : "Update failed.",
    };
  }
}
