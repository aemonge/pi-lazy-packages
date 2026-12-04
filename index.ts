import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveLazyPlan } from "./plan.ts";
import type { LazyPlan } from "./plan.ts";
import { loadLazy } from "./load.ts";
import { updateLazy } from "./update.ts";
import { checkUpdates } from "./check.ts";

/**
 * Must stay a .ts file: pi's jiti transpiles it and rewrites its import() to jiti's importer (a .js loader would import natively and fail on .ts entries).
 * Design: docs/superpowers/specs/2026-12-03-lazy-packages-design.md
 */
export default function (pi: ExtensionAPI): void {
  let ready: Promise<void> | undefined;
  let shutdown = false;
  let plan: LazyPlan = { load: [], skip: [] };
  // Lazy packages are not declared in `packages`, so pi would never see their skills, prompts and themes: hand them over here.
  pi.on("resources_discover", () => ({
    skillPaths: [...new Set(plan.load.flatMap((p) => p.resources.skills))],
    promptPaths: [...new Set(plan.load.flatMap((p) => p.resources.prompts))],
    themePaths: [...new Set(plan.load.flatMap((p) => p.resources.themes))],
  }));
  pi.on("session_start", (ev, ctx) => {
    // Settings are read once per runtime: /reload rebuilds the runtime and runs this again.
    plan = resolveLazyPlan(pi.getSettings(), getAgentDir());
    ready = loadLazy(pi, plan, ev, ctx, () => shutdown);
    // Not returned, so the gate never waits for the registry; a failed check is swallowed.
    ready
      .then(() => checkUpdates(plan.load))
      .then((available) => {
        if (available.length > 0 && !shutdown) ctx.ui.notify(`updates available: ${available.join(", ")} — /lazy-update`, "info");
      })
      .catch(() => {});
    return ready;
  });
  pi.on("before_agent_start", async () => {
    await ready;
  });
  pi.on("session_shutdown", () => {
    shutdown = true;
  });
  // /lazy-update is `pi update` for the lazy list (docs/superpowers/specs/2026-12-04-lazy-update-design.md); nothing else ever installs.
  pi.registerCommand("lazy-update", {
    description: "Update the lazy packages with npm (name@latest), then /reload",
    handler: async (_args, ctx) => {
      try {
        ctx.ui.notify(await updateLazy(plan.load, getAgentDir(), undefined, npmCommand(pi)), "info");
      } catch (e) {
        ctx.ui.notify(`lazy-update: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    },
  });
}

// pi's getNpmCommand: a configured wrapper is used verbatim; otherwise npm from PATH.
const npmCommand = (pi: ExtensionAPI): string[] => {
  const configured = pi.getSettings().npmCommand;
  return configured && configured.length > 0 ? configured : ["npm"];
};
