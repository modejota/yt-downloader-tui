/**
 * Compiles the app into a single self-contained executable per target:
 *
 *   bun scripts/build.ts                     # current platform
 *   bun scripts/build.ts linux-x64 darwin-arm64
 *   bun scripts/build.ts all
 *
 * Uses `--minify --trim --trim-locales=en,es` to strip unused Bun/Node runtime APIs and locales,
 * and embeds `assets/icon.ico` + Windows PE metadata when building Windows executables on Windows.
 * Cross-compiling needs every target's OpenTUI native package:
 *   bun install --os="*" --cpu="*"
 */
import fs from "node:fs";
import path from "node:path";

import pkg from "../package.json";

const ROOT = path.resolve(import.meta.dir, "..");

const ENTRYPOINT = path.join(ROOT, "src", "index.tsx");

const ICON_PATH = path.join(ROOT, "assets", "icon.ico");

const TARGETS = ["windows-x64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"] as const;

type Target = (typeof TARGETS)[number];

function parseTarget(name: string): Target {
  const target = TARGETS.find((candidate) => candidate === name);

  if (target === undefined) {
    throw new Error(`Unknown target "${name}". Use one of: ${TARGETS.join(", ")}, all`);
  }

  return target;
}

function buildTarget(target: Target): void {
  const isWindows = target.startsWith("windows");
  const extension = isWindows ? ".exe" : "";
  const outfile = path.join(ROOT, "dist", `yt-downloader-tui-${target}${extension}`);
  fs.mkdirSync(path.dirname(outfile), { recursive: true });

  const args = [
    "build",
    "--compile",
    `--target=bun-${target}`,
    "--bytecode",
    "--format=esm",
    "--minify",
    "--trim",
    "--trim-locales=en,es",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "--define",
    'process.env.NODE_ENV="production"',
    `--outfile=${outfile}`,
  ];

  // Windows PE icon/metadata embedding requires running on a Windows host.
  if (isWindows && process.platform === "win32") {
    if (fs.existsSync(ICON_PATH)) args.push(`--windows-icon=${ICON_PATH}`);
    args.push(
      "--windows-title=yt-downloader-tui",
      "--windows-description=YouTube audio downloader TUI",
      `--windows-version=${pkg.version}`,
    );
  }

  args.push(ENTRYPOINT);

  const proc = Bun.spawnSync(["bun", ...args], {
    cwd: ROOT,
    stdout: "inherit",
    stderr: "inherit",
  });

  if (proc.exitCode !== 0) {
    throw new Error(`Build failed for ${target} (exit code ${proc.exitCode})`);
  }

  const sizeMb = (fs.statSync(outfile).size / 1024 / 1024).toFixed(2);
  console.log(`Built ${path.relative(ROOT, outfile)} (${sizeMb} MB)`);
}

const hostTarget = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;

const requested = process.argv.slice(2);

const targets: readonly Target[] = requested.includes("all")
  ? TARGETS
  : (requested.length === 0 ? [hostTarget] : requested).map(parseTarget);

for (const target of targets) {
  buildTarget(target);
}
