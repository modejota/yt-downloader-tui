import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";

import { APP_VERSION } from "@/updater/index";
import { App } from "@/ui/app";

if (process.argv.includes("--version") || process.argv.includes("-v")) {
  console.log(`yt-downloader-tui v${APP_VERSION}`);
  process.exit(0);
}

// Screens report DomainErrors themselves; OpenTUI's console overlay would show users stack traces.
const renderer = await createCliRenderer({ exitOnCtrlC: true, openConsoleOnError: false });
createRoot(renderer).render(<App />);
