import { runCliIfRequested } from "@/cli/index";

async function main(): Promise<void> {
  if (await runCliIfRequested(process.argv.slice(2))) {
    process.exit(process.exitCode ?? 0);
  }

  const [{ createCliRenderer }, { createRoot }, { App }] = await Promise.all([
    import("@opentui/core"),
    import("@opentui/react"),
    import("@/ui/app"),
  ]);

  // Screens report DomainErrors themselves; OpenTUI's console overlay would show users stack traces.
  const renderer = await createCliRenderer({ exitOnCtrlC: true, openConsoleOnError: false });
  createRoot(renderer).render(<App />);
}

void main();
