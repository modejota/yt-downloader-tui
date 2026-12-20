import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";

import { runCliIfRequested } from "@/cli/index";
import { App } from "@/ui/app";

if (await runCliIfRequested(process.argv.slice(2))) {
  process.exit(process.exitCode ?? 0);
}

// Screens report DomainErrors themselves; OpenTUI's console overlay would show users stack traces.
const renderer = await createCliRenderer({ exitOnCtrlC: true, openConsoleOnError: false });

createRoot(renderer).render(<App />);
