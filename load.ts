import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ExtensionHandler, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { LazyPackage, LazyPlan } from "./plan.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// One launch's measurement of a package, with the version that launch loaded when the manifest declared one.
type Timing = { ms: number; version?: string };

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
  const rank = (p: LazyPackage) => timings[p.source]?.ms ?? Number.MAX_SAFE_INTEGER;
  const order = [...plan.load].sort((a, b) => rank(a) - rank(b));
  const changed = updatedSince(order, timings);
  if (changed.length > 0) notify(`updated since last launch: ${changed.join(", ")}`, "info");
  const measured: Record<string, Timing> = {};
  const names = order.map((p) => p.source.slice(4));
  ctx.ui.setStatus("lazy-packages", `loading ${names.join(", ")}…`);
  try {
    for (const { source, entries, version } of order) {
      await new Promise((r) => setImmediate(r)); // one loop turn between packages: stdin drains, so typing echoes while the load runs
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
      measured[source] = { ms: Math.round(performance.now() - t0), ...(version ? { version } : {}) };
    }
  } finally {
    ctx.ui.setStatus("lazy-packages", undefined);
  }
  writeTimings(getAgentDir(), { ...timings, ...measured }); // keep other projects' timings — only current sources are looked up; the whole file comes back in the new shape
  // Info, and only once something was planned: the load is routine, and an empty plan must stay silent.
  notify(`lazy packages loaded: ${names.join(", ")}`, "info");
}

// Under cache/ like pi's own caches, out of the agent-dir root (aemonge, 2026-12-04).
const timingsPath = (agentDir: string) => join(agentDir, "cache", "pi-lazy-packages", "timings.json");

// A bare number is the previous format: ms only, no known version. Anything else is ignored.
const asTiming = (value: unknown): Timing | undefined => {
  if (typeof value === "number") return Number.isFinite(value) ? { ms: value } : undefined;
  const { ms, version } = (value ?? {}) as { ms?: unknown; version?: unknown };
  if (typeof ms !== "number" || !Number.isFinite(ms)) return undefined;
  return typeof version === "string" ? { ms, version } : { ms };
};

function readTimings(agentDir: string): Record<string, Timing> {
  try {
    const parsed = JSON.parse(readFileSync(timingsPath(agentDir), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed)
        .map(([source, value]): [string, Timing | undefined] => [source, asTiming(value)])
        .filter((e): e is [string, Timing] => e[1] !== undefined),
    );
  } catch {
    return {}; // missing, unreadable or not an object: the listed order
  }
}

function writeTimings(agentDir: string, timings: Record<string, Timing>): void {
  try {
    const path = timingsPath(agentDir);
    mkdirSync(dirname(path), { recursive: true }); // inside the same try: a fresh install has no cache/ yet, and a read-only home fails here as silently as the write
    writeFileSync(path, JSON.stringify(timings));
  } catch {
    // best effort: a read-only home is a valid setup, the next launch just uses the listed order
  }
}

// Compared only when both launches know the version: a first launch, or a bare-number timing, has no previous one.
const updatedSince = (order: LazyPackage[], timings: Record<string, Timing>): string[] =>
  order.flatMap((p) => {
    const previous = timings[p.source]?.version;
    return p.version && previous && previous !== p.version ? [`${p.name} ${previous} → ${p.version}`] : [];
  });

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
