import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { resolveLazyPlan } from "../plan.ts";

const AGENT = join(import.meta.dirname, "fixtures/agent");
const dir = (name: string) => join(AGENT, "npm", "node_modules", name);
const NO_RESOURCES = { skills: [], prompts: [], themes: [] };
const ALSO_IN_PACKAGES = "also in packages (remove it there or here)";

test("absent or empty lazyPackages → empty plan", () => {
  assert.deepEqual(resolveLazyPlan({}, AGENT), { load: [], skip: [] });
  assert.deepEqual(resolveLazyPlan({ packages: ["npm:alpha"], lazyPackages: [] }, AGENT), { load: [], skip: [] });
});

test("a lazy package is not declared in packages: it resolves straight from npm/node_modules", () => {
  assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: ["npm:beta"] }, AGENT), {
    load: [{ source: "npm:beta", name: "beta", dir: dir("beta"), entries: [dir("beta/index.js")], resources: { skills: [dir("beta/skills")], prompts: [], themes: [] }, version: "1.0.0" }],
    skip: [],
  });
});

test("a source also declared in packages (string form) is skipped", () => {
  const source = "npm:manifest-file";
  assert.deepEqual(resolveLazyPlan({ packages: [source], lazyPackages: [source] }, AGENT), {
    load: [],
    skip: [{ source, reason: ALSO_IN_PACKAGES }],
  });
});

test("a global eager package hidden by a project packages array is still skipped", () => {
  assert.deepEqual(resolveLazyPlan({ packages: ["npm:manifest-file"], lazyPackages: ["npm:alpha", "npm:beta"] }, AGENT), {
    load: [{ source: "npm:beta", name: "beta", dir: dir("beta"), entries: [dir("beta/index.js")], resources: { skills: [dir("beta/skills")], prompts: [], themes: [] }, version: "1.0.0" }],
    skip: [{ source: "npm:alpha", reason: ALSO_IN_PACKAGES }],
  });
});

test("other packages in packages do not interfere: the manifest file entry loads", () => {
  const source = "npm:manifest-file";
  assert.deepEqual(resolveLazyPlan({ packages: ["npm:alpha"], lazyPackages: [source] }, AGENT), {
    load: [{ source, name: "manifest-file", dir: dir("manifest-file"), entries: [dir("manifest-file/index.ts")], resources: NO_RESOURCES }],
    skip: [],
  });
});

test("a source also declared in packages (object form) is skipped", () => {
  const source = "npm:manifest-file";
  for (const pkg of [{ source, extensions: [] }, { source }]) {
    assert.deepEqual(resolveLazyPlan({ packages: [pkg], lazyPackages: [source] }, AGENT), {
      load: [],
      skip: [{ source, reason: ALSO_IN_PACKAGES }],
    });
  }
});

test("unsupported source", () => {
  assert.deepEqual(resolveLazyPlan({ lazyPackages: ["git:github.com/x/y"] }, AGENT), {
    load: [],
    skip: [{ source: "git:github.com/x/y", reason: "unsupported source (only npm:)" }],
  });
});

test("scoped name and @version suffix resolve to the package dir", () => {
  const plan = resolveLazyPlan(
    { packages: [], lazyPackages: ["npm:@scope/pkg@1.2.3", "npm:plain@2.0.0"] },
    AGENT,
  );
  assert.deepEqual(plan.load.map((p) => p.dir), [dir("@scope/pkg"), dir("plain")]);
  assert.deepEqual(plan.load.map((p) => p.name), ["@scope/pkg", "plain"]);
  assert.deepEqual(plan.skip, []);
});

test("listed twice loads once", () => {
  const source = "npm:manifest-file";
  assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: [source, source] }, AGENT), {
    load: [{ source, name: "manifest-file", dir: dir("manifest-file"), entries: [dir("manifest-file/index.ts")], resources: NO_RESOURCES }],
    skip: [{ source, reason: "already listed" }],
  });
});

test("not installed", () => {
  const source = "npm:missing-dir";
  assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: [source] }, AGENT), {
    load: [],
    skip: [{ source, reason: "not installed" }],
  });
});

test("no extension entry", () => {
  for (const source of ["npm:skills-only", "npm:no-entry"]) {
    assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: [source] }, AGENT), {
      load: [],
      skip: [{ source, reason: "no extension entry" }],
    });
  }
});

test("non-string entries", () => {
  assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: [42] }, AGENT), {
    load: [],
    skip: [{ source: "42", reason: "not a string" }],
  });
});

test("entry discovery matches pi's resource loader", () => {
  const expected: Record<string, string[]> = {
    "manifest-dir-index": ["src/index.ts"],
    "manifest-dir-flat": ["ext/a.ts", "ext/b.js", "ext/sub/index.js"],
    "manifest-glob": ["ext/one.ts", "ext/two.ts"],
    "dir-manifest": ["ext/deep/first.ts"],
    conventional: ["extensions/index.js"],
  };
  const plan = resolveLazyPlan({ packages: [], lazyPackages: Object.keys(expected).map((s) => `npm:${s}`) }, AGENT);
  assert.deepEqual(plan.skip, []);
  assert.deepEqual(
    Object.fromEntries(plan.load.map((p) => [p.source.slice(4), p.entries.map((e) => e.slice(p.dir.length + 1)).sort()])),
    expected,
  );
});

test("a directory lists one level deep; subdirectories are only resolved, like pi", () => {
  const source = "npm:nested-no-index";
  assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: [source] }, AGENT), {
    load: [{ source, name: "nested-no-index", dir: dir("nested-no-index"), entries: [dir("nested-no-index/ext/keep.ts")], resources: NO_RESOURCES }],
    skip: [],
  });
});

test("a symbolic link is followed and classified by its target, like pi", () => {
  const source = "npm:symlink-file";
  const plan = resolveLazyPlan({ packages: [], lazyPackages: [source] }, AGENT);
  assert.deepEqual(plan.skip, []);
  assert.deepEqual(plan.load[0].entries.sort(), [dir("symlink-file/ext/link.ts"), dir("symlink-file/ext/real.js")]);
});

test("pi.extensions: [] is declared, so the conventional extensions dir is not used", () => {
  const source = "npm:empty-extensions-dir";
  assert.deepEqual(resolveLazyPlan({ packages: [], lazyPackages: [source] }, AGENT), {
    load: [],
    skip: [{ source, reason: "no extension entry" }],
  });
});

test("declared skills, prompts and themes are carried as existing paths; an exclusion-only field carries nothing", () => {
  const plan = resolveLazyPlan({ packages: [], lazyPackages: ["npm:with-resources"] }, AGENT);
  assert.deepEqual(plan.skip, []);
  assert.deepEqual(plan.load[0].resources, {
    skills: [dir("with-resources/skills")],
    prompts: [dir("with-resources/prompts/review.md")],
    themes: [],
  });
});

test("a package without resource fields carries its conventional skills dir", () => {
  const plan = resolveLazyPlan({ packages: [], lazyPackages: ["npm:conventional"] }, AGENT);
  assert.deepEqual(plan.skip, []);
  assert.deepEqual(plan.load[0].resources, { skills: [dir("conventional/skills")], prompts: [], themes: [] });
});

test("a declared extensions field alone suppresses the conventional skills dir, like pi's hasManifestResourceFields", () => {
  const plan = resolveLazyPlan({ packages: [], lazyPackages: ["npm:manifest-file"] }, AGENT);
  assert.deepEqual(plan.skip, []);
  assert.deepEqual(plan.load[0].resources, NO_RESOURCES);
});

test("declared resource paths: a leading + is stripped, !/- entries and missing paths are dropped", () => {
  const plan = resolveLazyPlan({ packages: [], lazyPackages: ["npm:plain"] }, AGENT);
  assert.deepEqual(plan.skip, []);
  assert.deepEqual(plan.load[0].resources, { skills: [dir("plain/skills")], prompts: [], themes: [] });
});
