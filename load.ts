import type { ExtensionAPI, ExtensionContext, ExtensionHandler, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import type { LazyPlan } from "./plan.ts";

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

  const names = plan.load.map((p) => p.source.slice(4));
  ctx.ui.setStatus("lazy-packages", `loading ${names.join(", ")}…`);
  try {
    for (const { source, entries } of plan.load) {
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
    }
  } finally {
    ctx.ui.setStatus("lazy-packages", undefined);
  }
  // Info, and only once something was planned: the load is routine, and an empty plan must stay silent.
  notify(`lazy packages loaded: ${names.join(", ")}`, "info");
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
