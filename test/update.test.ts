import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateLazy } from "../update.ts";
import type { NpmRunner } from "../update.ts";

// A throwaway agent dir with two installed packages: never the real ~/.pi/agent, and npm itself is never spawned (the runner is a fake).
const agentDir = mkdtempSync(join(tmpdir(), "pi-lazy-update-"));
const npmRoot = join(agentDir, "npm");
const writeVersion = (name: string, version: string) => {
  mkdirSync(join(npmRoot, "node_modules", name), { recursive: true });
  writeFileSync(join(npmRoot, "node_modules", name, "package.json"), JSON.stringify({ name, version }));
};
after(() => rmSync(agentDir, { recursive: true, force: true }));
beforeEach(() => {
  writeVersion("a", "1.0.0");
  writeVersion("b", "2.0.0");
});

const a = { name: "a", version: "1.0.0" };
const b = { name: "b", version: "2.0.0" };
const piArgs = ["--legacy-peer-deps", "--no-audit", "--no-fund"]; // pi's getNpmInstallArgs, npm case

// Records each call and installs the given versions, as `npm install name@latest` would.
function fakeRun(installed: Record<string, string> = { a: "1.1.0" }) {
  const calls: { command: string[]; cwd: string }[] = [];
  const run: NpmRunner = async (command, cwd) => {
    calls.push({ command, cwd });
    for (const [name, version] of Object.entries(installed)) {
      writeVersion(name, version);
    }
    return { code: 0, stderr: "" };
  };
  return { calls, run };
}

test("installs name@latest for every package with pi's npm arguments", async () => {
  const { calls, run } = fakeRun();
  await updateLazy([a, b], agentDir, run);
  const root = realpathSync(npmRoot);
  assert.deepEqual(calls, [{ command: ["npm", "install", "a@latest", "b@latest", "--prefix", root, ...piArgs], cwd: root }]);
});

test("reports from → to and asks for /reload", async () => {
  // b is unchanged, so it is not listed.
  assert.equal(await updateLazy([a, b], agentDir, fakeRun().run), "updated: a 1.0.0 → 1.1.0 — /reload to apply");
});

test("honors a configured npm command wrapper", async () => {
  const { calls, run } = fakeRun();
  await updateLazy([a], agentDir, run, ["bun", "x", "npm"]);
  assert.deepEqual(calls[0].command.slice(0, 4), ["bun", "x", "npm", "install"]);
});

test("an empty list updates nothing and runs nothing", async () => {
  const { calls, run } = fakeRun();
  assert.equal(await updateLazy([], agentDir, run), "nothing to update");
  assert.deepEqual(calls, []);
});

test("a failing npm exits with stderr in the error", async () => {
  const stderr = "npm ERR! code E404\nnpm ERR! 404 Not Found - GET https://registry.npmjs.org/nope";
  const run: NpmRunner = async () => ({ code: 1, stderr });
  await assert.rejects(updateLazy([a], agentDir, run), (e: Error) => e.message.includes(stderr));
});
