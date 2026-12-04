import test, { after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import entry from "../index.ts";

const AGENT = join(import.meta.dirname, "fixtures/agent");
// ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING: Node will not type-strip .ts under node_modules (production goes through jiti), so the agent tree is loaded from a copy.
const agentCopy = mkdtempSync(join(tmpdir(), "pi-lazy-"));
cpSync(AGENT, agentCopy, { recursive: true });
// The fixture's global packages: ["npm:alpha"] would make alpha "also in packages" and skipped: the order tests below need it loadable.
writeFileSync(join(agentCopy, "settings.json"), '{"packages":[]}');
// ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING: Node will not type-strip the fixture's alpha/index.ts under node_modules, but it realpaths before that check: the copy's alpha moves out and is linked back so the order tests below can load it.
renameSync(join(agentCopy, "npm", "node_modules", "alpha"), join(agentCopy, "alpha"));
symlinkSync(join(agentCopy, "alpha"), join(agentCopy, "npm", "node_modules", "alpha"));
after(() => rmSync(agentCopy, { recursive: true, force: true }));

const LAZY_SETTINGS = {
  packages: ["npm:manifest-file"],
  lazyPackages: ["npm:beta", "npm:missing-dir"],
};
const ev = { type: "session_start", reason: "startup" };
const discoverEv = { type: "resources_discover", cwd: agentCopy, reason: "startup" };
const g = globalThis as any;
// The registry check runs after every load below: this stub keeps the file off the network (ok: false → no toast); the real fetch comes back in after().
const realFetch = g.fetch;
const quietFetch = async () => ({ ok: false });
g.fetch = quietFetch;
after(() => {
  g.fetch = realFetch;
});

type Handler = (ev: unknown, ctx: unknown) => unknown;

function wire(settings: unknown) {
  const handlers: Record<string, Handler[]> = {};
  const statuses: [string, string | undefined][] = [];
  const notes: { message: string; type: string | undefined }[] = [];
  const commands: { name: string; handler: unknown }[] = [];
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
    registerCommand(name: string, options: { handler: unknown }) {
      commands.push({ name, ...options });
    },
  };
  entry(pi as unknown as ExtensionAPI);
  return { pi: pi as unknown as ExtensionAPI, handlers, ctx: ctx as unknown as ExtensionContext, statuses, notes, commands };
}

test("entry exports an extension factory", () => {
  assert.equal(typeof entry, "function");
});

test("loader entry stays .ts", () => {
  // pi's jiti rewrites import() only inside modules it transpiles; a .js loader would import natively and fail on .ts entries.
  const extensions: string[] = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).pi.extensions;
  assert.ok(extensions.length > 0 && extensions.every((extension) => extension.endsWith(".ts")));
});

test("registers /lazy-update", () => {
  // Never invoked here: the real handler spawns npm.
  const { commands } = wire(LAZY_SETTINGS);
  assert.ok(commands.some((c) => c.name === "lazy-update" && typeof c.handler === "function"));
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

const timingsFile = join(agentCopy, "cache", "pi-lazy-packages", "timings.json");
mkdirSync(dirname(timingsFile), { recursive: true }); // the seeds below write the file directly, so its parent must exist; the loader creates it itself ("writes one timing per loaded package")
const factories = () => g.__lazyLog.filter((m: string) => m.endsWith(":factory"));
const settings = (lazyPackages: string[]) => ({ packages: [], lazyPackages });

test("loads fastest first by the previous launch's timings", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, JSON.stringify({ "npm:beta": 5, "npm:alpha": 900 }));
    const { handlers, ctx, notes } = wire(settings(["npm:alpha", "npm:beta"]));
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(factories(), ["beta:factory", "alpha:factory"]);
    assert.equal(notes.at(-1)?.message, "lazy packages loaded: beta, alpha");
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("an unmeasured package loads after the measured ones", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, JSON.stringify({ "npm:beta": 900 }));
    // alpha has no timing: even though beta is slow, measured beats unmeasured.
    const { handlers, ctx } = wire(settings(["npm:alpha", "npm:beta"]));
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(factories(), ["beta:factory", "alpha:factory"]);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("writes one timing per loaded package", async () => {
  rmSync(timingsFile, { force: true });
  rmSync(join(agentCopy, "cache"), { recursive: true, force: true }); // no cache/ yet: a fresh install must still persist
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    const { handlers, ctx } = wire(LAZY_SETTINGS); // beta loads, missing-dir is skipped
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    const timings = JSON.parse(readFileSync(timingsFile, "utf8"));
    assert.deepEqual(Object.keys(timings), ["npm:beta"]);
    assert.ok(Number.isFinite(timings["npm:beta"].ms) && timings["npm:beta"].ms >= 0);
    assert.equal(timings["npm:beta"].version, "1.0.0");
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("a bare number in the timings file is read as ms without version", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, JSON.stringify({ "npm:beta": 5, "npm:gamma": 7 }));
    const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.ok(!notes.some((n) => n.message.startsWith("updated")));
    const after = JSON.parse(readFileSync(timingsFile, "utf8"));
    assert.equal(after["npm:beta"].version, "1.0.0");
    assert.deepEqual(after["npm:gamma"], { ms: 7 }); // kept, inert, upgraded to the new shape
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("toasts when a package's version changed since the last launch", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, JSON.stringify({ "npm:beta": { ms: 5, version: "0.9.0" } }));
    const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.ok(notes.some((n) => n.type === "info" && n.message === "updated since last launch: beta 0.9.0 → 1.0.0"));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("no updated toast when the version is unchanged", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, JSON.stringify({ "npm:beta": { ms: 5, version: "1.0.0" } }));
    const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.ok(!notes.some((n) => n.message.startsWith("updated")));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("offers available updates once the load is done", async () => {
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  g.fetch = async () => ({ ok: true, json: async () => ({ version: "9.9.9" }) });
  try {
    const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx); // resolves before the toast: session_start never waits for the registry
    assert.ok(!notes.some((n) => n.message.startsWith("updates available")));
    const deadline = Date.now() + 2000;
    while (!notes.some((n) => n.message.startsWith("updates available")) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(notes.some((n) => n.type === "info" && n.message === "updates available: beta 1.0.0 → 9.9.9 — /lazy-update"));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    g.fetch = quietFetch;
  }
});

test("keeps the timings of packages outside the current list", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, JSON.stringify({ "npm:gamma": 7 })); // gamma is in no list: it stands for another project's package
    const { handlers, ctx } = wire(LAZY_SETTINGS); // beta loads, missing-dir is skipped
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(timingsFile, "utf8"))).sort(), ["npm:beta", "npm:gamma"]);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("a malformed timings file is ignored and replaced", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    writeFileSync(timingsFile, "not json");
    const { handlers, ctx } = wire(settings(["npm:alpha", "npm:beta"]));
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(factories(), ["alpha:factory", "beta:factory"]); // listed order
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(timingsFile, "utf8"))), ["npm:alpha", "npm:beta"]);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { force: true });
  }
});

test("an unwritable timings path neither breaks the load nor the toast", async () => {
  rmSync(timingsFile, { force: true });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentCopy;
  try {
    mkdirSync(timingsFile, { recursive: true }); // a directory at the file path: read and write both throw
    const { handlers, ctx, notes } = wire(LAZY_SETTINGS);
    g.__lazyLog = [];
    g.__lazyCtx = ctx;
    await handlers.session_start[0](ev, ctx);
    assert.deepEqual(g.__lazyLog, ["beta:factory", "beta:start:startup:true"]);
    assert.equal(notes.at(-1)?.message, "lazy packages loaded: beta");
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(timingsFile, { recursive: true, force: true });
  }
});
