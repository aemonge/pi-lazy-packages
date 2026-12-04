import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ExtensionHandler, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LazyPackage, LazyPlan } from "./plan.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function loadLazy(
  pi: ExtensionAPI,
  plan: LazyPlan,
  ev: SessionStartEvent,
  ctx: ExtensionContext,
  isShutdown: () => boolean = () => false,
): Promise<void> {
  const notify = (text: string, type: "warning" | "error" | "info") => {
    if (!isShutdown()) ctx.ui.notify(text, type);
  };
  for (const { source, reason } of plan.skip) notify(`${source}: ${reason}`, "warning");
  if (plan.load.length === 0) return;

  // Fastest first by the previous launch's timings; unmeasured go last, and the stable sort keeps the listed order among equals.
  const timings = readTimings(getAgentDir());
  const rank = (p: LazyPackage) => timings[p.source] ?? Number.MAX_SAFE_INTEGER;
  const order = [...plan.load].sort((a, b) => rank(a) - rank(b));
  const measured: Record<string, number> = {};
  const names = order.map((p) => p.source.slice(4));
  ctx.ui.setStatus("lazy-packages", `loading ${names.join(", ")}…`);
  try {
    for (const { source, entries } of order) {
      const t0 = performance.now();
      for (const entry of entries) {
        if (isShutdown()) return;
        try {
          const mod = await import(entry);
          if (typeof mod.default !== "function") {
            notify(`${source}: ${entry} has no default export`, "error");
            continue;
          }
          const deferred: ExtensionHandler<SessionStartEvent>[] = [];
          await mod.default(lateApi(pi, deferred));
          for (const handler of deferred) {
            try {
              await handler(ev, ctx);
            } catch (e) {
              notify(`${source}: ${entry}: ${message(e)}`, "error");
            }
          }
        } catch (e) {
          notify(`${source}: ${entry}: ${message(e)}`, "error");
        }
      }
      measured[source] = Math.round(performance.now() - t0);
    }
  } finally {
    ctx.ui.setStatus("lazy-packages", undefined);
  }
  writeTimings(getAgentDir(), { ...timings, ...measured }); // keep other projects' timings — only current sources are looked up
  // Info, and only once something was planned: the load is routine, and an empty plan must stay silent.
  notify(`lazy packages loaded: ${names.join(", ")}`, "info");
}

function readTimings(agentDir: string): Record<string, number> {
  try {
    const parsed = JSON.parse(readFileSync(join(agentDir, "pi-lazy-packages-timings.json"), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));
  } catch {
    return {}; // missing, unreadable or not an object: the listed order
  }
}

function writeTimings(agentDir: string, timings: Record<string, number>): void {
  try {
    writeFileSync(join(agentDir, "pi-lazy-packages-timings.json"), JSON.stringify(timings));
  } catch {
    // best effort: a read-only home is a valid setup, the next launch just uses the listed order
  }
}

function lateApi(pi: ExtensionAPI, deferred: ExtensionHandler<SessionStartEvent>[]): ExtensionAPI {
  // pi snapshots handlers before an emission, so a session_start handler registered this late only fires if replayed.
  return new Proxy(pi, {
    get(target, prop) {
      if (prop === "on") {
        return (event: string, handler: ExtensionHandler<SessionStartEvent>) => {
          if (event === "session_start") deferred.push(handler);
          return (target.on as (event: string, handler: ExtensionHandler<SessionStartEvent>) => () => void)(event, handler);
        };
      }
      const v: unknown = Reflect.get(target, prop);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
