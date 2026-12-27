import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadLazy } from "../load.ts";
import type { LazyPackage } from "../plan.ts";

const AGENT = join(import.meta.dirname, "fixtures/agent/npm/node_modules");
const FIXTURES = join(import.meta.dirname, "fixtures/lazy");
// ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING: Node will not type-strip .ts under node_modules (production goes through jiti), so alpha is loaded from a copy.
const tmp = mkdtempSync(join(tmpdir(), "pi-lazy-"));
cpSync(join(AGENT, "alpha"), join(tmp, "alpha"), { recursive: true });
// loadLazy reads and writes <agentDir>/cache/pi-lazy-packages/timings.json and these tests call it directly: keep it in the temp dir, cleared per test, never in the real agent dir.
process.env.PI_CODING_AGENT_DIR = tmp;
const timingsFile = join(tmp, "cache", "pi-lazy-packages", "timings.json");
beforeEach(() => rmSync(timingsFile, { force: true }));
after(() => rmSync(tmp, { recursive: true, force: true }));

const alphaEntry = join(tmp, "alpha/index.ts");
const betaEntry = join(AGENT, "beta/index.js");
const ev = { type: "session_start", reason: "startup" } as const;
const g = globalThis as any;

function fakePi() {
  const handlers: Record<string, unknown[]> = {};
  const tools: string[] = [];
  const pi = {
    on(event: string, handler: unknown) {
      handlers[event] ||= [];
      handlers[event].push(handler);
      return () => {};
    },
    registerTool(tool: { name: string }) {
      tools.push(tool.name);
    },
  };
  return { pi: pi as unknown as ExtensionAPI, handlers, tools };
}

function fakeCtx() {
  const statuses: [string, string | undefined][] = [];
  const notes: { message: string; type: string | undefined }[] = [];
  const calls: unknown[] = [];
  const ctx = {
    ui: {
      setStatus(key: string, text: string | undefined) {
        calls.push([key, text]);
        statuses.push([key, text]);
      },
      notify(message: string, type?: string) {
        calls.push({ message, type });
        notes.push({ message, type });
      },
    },
  };
  return { ctx: ctx as unknown as ExtensionContext, statuses, notes, calls };
}

const pkg = (source: string, entries: string[]): LazyPackage => ({ source, name: source.slice(4), dir: "", entries, resources: { skills: [], prompts: [], themes: [] } });

test("empty plan makes no UI calls", async () => {
  const { pi } = fakePi();
  const { ctx, statuses, notes } = fakeCtx();
  await loadLazy(pi, { load: [], skip: [] }, ev, ctx);
  assert.deepEqual(statuses, []);
  assert.deepEqual(notes, []);
});

test("skips are warned before anything loads", async () => {
  const { pi } = fakePi();
  const { ctx, notes } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  const plan = { load: [pkg("npm:alpha", [alphaEntry])], skip: [{ source: "npm:x", reason: "no extension entry" }] };
  await loadLazy(pi, plan, ev, ctx);
  assert.deepEqual(notes[0], { message: "npm:x: no extension entry", type: "warning" });
  assert.ok(g.__lazyLog.includes("alpha:factory"));
});

test("loads in order and replays session_start with the loader's event and ctx", async () => {
  const { pi } = fakePi();
  const { ctx, statuses } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  await loadLazy(pi, { load: [pkg("npm:alpha", [alphaEntry]), pkg("npm:beta", [betaEntry])], skip: [] }, ev, ctx);
  assert.deepEqual(g.__lazyLog, ["alpha:factory", "alpha:start:startup:true", "beta:factory", "beta:start:startup:true"]);
  assert.deepEqual(statuses, [["lazy-packages", "loading alpha, beta…"], ["lazy-packages", undefined]]);
});

test("yields to the event loop between packages", async () => {
  const tickEntry = join(FIXTURES, "tick/index.ts");
  // Pre-imported: a cold import yields macrotasks by itself, which would pass this test without the loader's yield.
  await import(tickEntry);
  await import(betaEntry);
  const { pi } = fakePi();
  const { ctx } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  await loadLazy(pi, { load: [pkg("npm:tick", [tickEntry]), pkg("npm:beta", [betaEntry])], skip: [] }, ev, ctx);
  assert.deepEqual(g.__lazyLog, ["tick:factory", "tick:start:startup:true", "tick:immediate", "beta:factory", "beta:start:startup:true"]);
});

test("non-session_start handlers register directly on pi", async () => {
  const { pi, handlers, tools } = fakePi();
  const { ctx } = fakeCtx();
  g.__lazyLog = [];
  await loadLazy(pi, { load: [pkg("npm:alpha", [alphaEntry])], skip: [] }, ev, ctx);
  assert.equal(handlers.input.length, 1);
  assert.ok(tools.includes("alpha_tool"));
});

test("import failure is reported and loading continues", async () => {
  const { pi } = fakePi();
  const { ctx, notes } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  await loadLazy(pi, { load: [pkg("npm:x", [join(FIXTURES, "nope/index.ts"), alphaEntry])], skip: [] }, ev, ctx);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].type, "error");
  assert.ok(notes[0].message.includes("nope/index.ts"));
  assert.ok(g.__lazyLog.includes("alpha:factory"));
  assert.deepEqual(notes[1], { message: "lazy packages loaded: x", type: "info" });
});

test("loaded notification after the last entry", async () => {
  const { pi } = fakePi();
  const { ctx, notes, calls } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  await loadLazy(pi, { load: [pkg("npm:alpha", [alphaEntry]), pkg("npm:beta", [betaEntry])], skip: [] }, ev, ctx);
  const loaded = { message: "lazy packages loaded: alpha, beta", type: "info" };
  assert.deepEqual(notes, [loaded]);
  assert.deepEqual(calls.at(-1), loaded);
});

test("factory throw is reported and loading continues", async () => {
  const { pi } = fakePi();
  const { ctx, notes } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  await loadLazy(pi, { load: [pkg("npm:throws", [join(FIXTURES, "throws/index.ts")]), pkg("npm:alpha", [alphaEntry])], skip: [] }, ev, ctx);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].type, "error");
  assert.ok(notes[0].message.includes("boom"));
  assert.deepEqual(notes[1], { message: "lazy packages loaded: throws, alpha", type: "info" });
  assert.ok(g.__lazyLog.includes("alpha:factory"));
});

test("replayed handler throw is reported, not fatal", async () => {
  const { pi } = fakePi();
  const { ctx, notes } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  await loadLazy(pi, { load: [pkg("npm:badstart", [join(FIXTURES, "badstart/index.ts")]), pkg("npm:alpha", [alphaEntry])], skip: [] }, ev, ctx);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].type, "error");
  assert.ok(notes[0].message.includes("late boom"));
  assert.deepEqual(notes[1], { message: "lazy packages loaded: badstart, alpha", type: "info" });
  assert.ok(g.__lazyLog.includes("alpha:factory"));
});

test("no default export", async () => {
  const { pi } = fakePi();
  const { ctx, notes } = fakeCtx();
  await loadLazy(pi, { load: [pkg("npm:noexport", [join(FIXTURES, "noexport/index.ts")])], skip: [] }, ev, ctx);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].type, "error");
  assert.ok(notes[0].message.includes("no default export"));
  assert.deepEqual(notes[1], { message: "lazy packages loaded: noexport", type: "info" });
});

test("shutdown mid-load stops silently", async () => {
  const { pi } = fakePi();
  const { ctx, statuses, notes } = fakeCtx();
  g.__lazyLog = [];
  g.__lazyCtx = ctx;
  const isShutdown = () => g.__lazyLog.includes("alpha:factory");
  await loadLazy(pi, { load: [pkg("npm:alpha", [alphaEntry]), pkg("npm:beta", [betaEntry])], skip: [] }, ev, ctx, isShutdown);
  assert.ok(!g.__lazyLog.includes("beta:factory"));
  assert.deepEqual(notes, []);
  assert.deepEqual(statuses.at(-1), ["lazy-packages", undefined]);
  assert.equal(existsSync(timingsFile), false);
});
