import test, { after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import entry from "../index.ts";

const AGENT = join(import.meta.dirname, "fixtures/agent");
// ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING: Node will not type-strip .ts under node_modules (production goes through jiti), so the agent tree is loaded from a copy.
const agentCopy = mkdtempSync(join(tmpdir(), "pi-lazy-"));
cpSync(AGENT, agentCopy, { recursive: true });
after(() => rmSync(agentCopy, { recursive: true, force: true }));

const LAZY_SETTINGS = {
  packages: ["npm:manifest-file"],
  lazyPackages: ["npm:beta", "npm:missing-dir"],
};
const ev = { type: "session_start", reason: "startup" };
const discoverEv = { type: "resources_discover", cwd: agentCopy, reason: "startup" };
const g = globalThis as any;

type Handler = (ev: unknown, ctx: unknown) => unknown;

function wire(settings: unknown) {
  const handlers: Record<string, Handler[]> = {};
  const statuses: [string, string | undefined][] = [];
  const notes: { message: string; type: string | undefined }[] = [];
  const ctx = {
    ui: {
      setStatus(key: string, text: string | undefined) {
        statuses.push([key, text]);
      },
      notify(message: string, type?: string) {
        notes.push({ message, type });
      },
    },
  };
  const pi = {
    on(event: string, handler: Handler) {
      handlers[event] ||= [];
      handlers[event].push(handler);
      return () => {};
    },
    getSettings: () => settings,
    registerTool() {},
  };
  entry(pi as unknown as ExtensionAPI);
  return { pi: pi as unknown as ExtensionAPI, handlers, ctx: ctx as unknown as ExtensionContext, statuses, notes };
}

test("entry exports an extension factory", () => {
  assert.equal(typeof entry, "function");
});

test("loader entry stays .ts", () => {
  // pi's jiti rewrites import() only inside modules it transpiles; a .js loader would import natively and fail on .ts entries.
  const extensions: string[] = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).pi.extensions;
  assert.ok(extensions.length > 0 && extensions.every((extension) => extension.endsWith(".ts")));
});

test("without lazyPackages the hooks are a no-op", async () => {
  const { handlers, ctx, statuses, notes } = wire({});
  await handlers.session_start[0](ev, ctx);
  assert.deepEqual(statuses, []);
  assert.deepEqual(notes, []);
  await handlers.before_agent_start[0](ev, ctx);
});

test("end to end against the fixture agent dir", async () => {
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    const { handlers, ctx, statuses, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(g.__lazyLog, ["beta:factory", "beta:start:startup:true"]);
    assert.deepEqual(notes, [
      { message: "npm:missing-dir: not installed", type: "warning" },
      { message: "lazy packages loaded: beta", type: "info" },
    ]);
    assert.deepEqual(statuses.at(-1), ["lazy-packages", undefined]);
    assert.equal(handlers.input?.length ?? 0, 0);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
});

test("resources_discover hands the planned packages' skills to pi", async () => {
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    const { handlers, ctx } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(await handlers.resources_discover[0](discoverEv, ctx), {
      skillPaths: [join(agentCopy, "npm/node_modules/beta/skills")],
      promptPaths: [],
      themePaths: [],
    });
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
});

test("resources_discover returns empty arrays before session_start and without lazyPackages", async () => {
  const empty = { skillPaths: [], promptPaths: [], themePaths: [] };
  const lazy = wire(LAZY_SETTINGS);
  assert.deepEqual(await lazy.handlers.resources_discover[0](discoverEv, lazy.ctx), empty);
  const none = wire({});
  await none.handlers.session_start[0](ev, none.ctx);
  assert.deepEqual(await none.handlers.resources_discover[0](discoverEv, none.ctx), empty);
});

test("session_shutdown before start loads nothing", async () => {
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    handlers.session_shutdown[0]({ type: "session_shutdown", reason: "quit" }, ctx);
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(g.__lazyLog, []);
    assert.deepEqual(notes, []);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
});
