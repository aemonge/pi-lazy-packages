import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const log = (message: string) => (globalThis as any).__lazyLog.push(message);

export default (pi: ExtensionAPI) => {
  log("tick:factory");
  setImmediate(() => log("tick:immediate"));
  pi.on("session_start", (ev, ctx) => log(`tick:start:${ev.reason}:${ctx === (globalThis as any).__lazyCtx}`));
};
