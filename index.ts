import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveLazyPlan } from "./plan.ts";
import { loadLazy } from "./load.ts";

/**
 * Must stay a .ts file: pi's jiti transpiles it and rewrites its import() to jiti's importer (a .js loader would import natively and fail on .ts entries).
 * Design: docs/superpowers/specs/2026-12-03-lazy-packages-design.md
 */
export default function (pi: ExtensionAPI): void {
  let ready: Promise<void> | undefined;
  let shutdown = false;
  pi.on("session_start", (ev, ctx) => {
    // Settings are read once per runtime: /reload rebuilds the runtime and runs this again.
    ready = loadLazy(pi, resolveLazyPlan(pi.getSettings(), getAgentDir()), ev, ctx, () => shutdown);
    return ready;
  });
  pi.on("before_agent_start", async () => {
    await ready;
  });
  pi.on("session_shutdown", () => {
    shutdown = true;
  });
}
