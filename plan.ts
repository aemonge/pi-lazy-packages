import { existsSync, globSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export type LazyPackage = { source: string; dir: string; entries: string[] };
export type LazySkip = { source: string; reason: string };
export type LazyPlan = { load: LazyPackage[]; skip: LazySkip[] };

export function resolveLazyPlan(settings: { packages?: unknown; lazyPackages?: unknown }, agentDir: string): LazyPlan {
  const load: LazyPackage[] = [];
  const skip: LazySkip[] = [];
  if (!Array.isArray(settings.lazyPackages)) return { load, skip };

  const seen = new Set<string>();
  for (const value of settings.lazyPackages) {
    if (typeof value !== "string") {
      skip.push({ source: String(value), reason: "not a string" });
      continue;
    }
    const source: string = value;
    if (seen.has(source)) {
      skip.push({ source, reason: "already listed" });
      continue;
    }
    seen.add(source);

    const entry = Array.isArray(settings.packages)
      ? (settings.packages as unknown[]).find((p) =>
          typeof p === "string" ? p === source : (p as { source?: unknown } | null)?.source === source,
        )
      : undefined;
    if (entry === undefined) {
      skip.push({ source, reason: "not in packages" });
      continue;
    }
    if (!source.startsWith("npm:")) {
      skip.push({ source, reason: "unsupported source (only npm:)" });
      continue;
    }
    const extensions = (entry as { extensions?: unknown } | null)?.extensions;
    if (typeof entry === "string" || !Array.isArray(extensions) || extensions.length > 0) {
      skip.push({ source, reason: 'still eager (set "extensions": [])' });
      continue;
    }

    const name = source.slice(4);
    const at = name.lastIndexOf("@");
    const dir = join(agentDir, "npm", "node_modules", at > 0 ? name.slice(0, at) : name);
    let pkg: { pi?: unknown } | null;
    try {
      pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    } catch {
      skip.push({ source, reason: "not installed" });
      continue;
    }
    const entries = findEntries(dir, pkg?.pi);
    if (entries.length === 0) {
      skip.push({ source, reason: "no extension entry" });
      continue;
    }
    load.push({ source, dir, entries });
  }
  return { load, skip };
}

function findEntries(dir: string, pi: unknown): string[] {
  const raw = (pi ?? {}) as Record<string, unknown>;
  // Same rule as pi's readPiManifest: a resource field counts as declared, even when empty, only if it is an array of strings.
  const manifest: Record<string, string[]> = {};
  for (const k of ["extensions", "skills", "prompts", "themes"]) {
    const v = raw[k];
    if (Array.isArray(v) && v.every((e) => typeof e === "string")) manifest[k] = v;
  }
  const declared = Object.keys(manifest).length > 0;
  const list = manifest.extensions;
  if (Array.isArray(list) && list.length > 0) {
    // shortcut: no .gitignore awareness and no node_modules exclusion inside globs, upgrade if a package relies on either.
    const expand = (pattern: string) => globSync(pattern, { cwd: dir }).map((match) => join(dir, match));
    const entries = [
      ...new Set(list.filter((e) => typeof e === "string" && !/^[!+-]/.test(e)).flatMap(expand).flatMap(collect)),
    ];
    // `!` entries exclude the paths they match (pi's applyPatterns); `+`/`-` entries are not sources and are dropped.
    const excluded = new Set(list.filter((e) => typeof e === "string" && e.startsWith("!")).flatMap((e) => expand(e.slice(1))));
    return entries.filter((e) => !excluded.has(e));
  }
  if (!declared && existsSync(join(dir, "extensions"))) return [...new Set(collect(join(dir, "extensions")))];
  return [];
}

function collect(path: string): string[] {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.isFile()) return [path];
  return stat.isDirectory() ? autoDir(path) : [];
}

function autoDir(dir: string): string[] {
  let declared: string[] = [];
  try {
    const ext: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))?.pi?.extensions;
    if (Array.isArray(ext)) {
      declared = ext.filter((e) => typeof e === "string").flatMap((e) => collect(resolve(dir, e)));
    }
  } catch {
    // no readable package.json: fall through to index / directory discovery
  }
  if (declared.length > 0) return [...new Set(declared)];
  for (const index of ["index.ts", "index.js"]) {
    if (existsSync(join(dir, index))) return [join(dir, index)];
  }
  const entries: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const path = join(dir, entry.name);
    if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".js"))) entries.push(path);
    else if (entry.isDirectory()) entries.push(...autoDir(path));
  }
  return [...new Set(entries)];
}
