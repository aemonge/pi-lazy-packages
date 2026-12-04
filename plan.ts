import { existsSync, globSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export type LazyPackage = {
  source: string;
  name: string; // the bare npm name: a ranged source's @version suffix is not part of it
  dir: string;
  entries: string[];
  resources: { skills: string[]; prompts: string[]; themes: string[] };
  version?: string; // only when the installed manifest declares a string version
};
export type LazySkip = { source: string; reason: string };
export type LazyPlan = { load: LazyPackage[]; skip: LazySkip[] };

export function resolveLazyPlan(settings: { packages?: unknown; lazyPackages?: unknown }, agentDir: string): LazyPlan {
  const load: LazyPackage[] = [];
  const skip: LazySkip[] = [];
  if (!Array.isArray(settings.lazyPackages)) return { load, skip };

  // pi loads global and project packages, while getSettings() shows only the merged view where a project array replaces the global one.
  let globalPackages: unknown;
  try {
    globalPackages = (JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")) as { packages?: unknown } | null)?.packages;
  } catch {
    // unreadable or invalid: only the merged view is available
  }
  const eager = [settings.packages, globalPackages].flatMap((list) => (Array.isArray(list) ? list : []) as unknown[]);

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

    // The lists are disjoint: a package pi imports eagerly must not be imported again here.
    const alsoEager = eager.some((p) =>
      typeof p === "string" ? p === source : (p as { source?: unknown } | null)?.source === source,
    );
    if (alsoEager) {
      skip.push({ source, reason: "also in packages (remove it there or here)" });
      continue;
    }
    if (!source.startsWith("npm:")) {
      skip.push({ source, reason: "unsupported source (only npm:)" });
      continue;
    }

    const name = source.slice(4);
    const at = name.lastIndexOf("@");
    const pkgName = at > 0 ? name.slice(0, at) : name;
    const dir = join(agentDir, "npm", "node_modules", pkgName);
    let pkg: { pi?: unknown; version?: unknown } | null;
    try {
      pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    } catch {
      skip.push({ source, reason: "not installed" });
      continue;
    }
    const { entries, resources } = findResources(dir, pkg?.pi);
    if (entries.length === 0) {
      skip.push({ source, reason: "no extension entry" });
      continue;
    }
    load.push({ source, name: pkgName, dir, entries, resources, ...(typeof pkg?.version === "string" ? { version: pkg.version } : {}) });
  }
  return { load, skip };
}

// pi's collectPackageResources: one validated manifest decides every resource type of the package.
function findResources(dir: string, pi: unknown): { entries: string[]; resources: LazyPackage["resources"] } {
  const raw = (pi ?? {}) as Record<string, unknown>;
  // Same rule as pi's readPiManifest: a resource field counts as declared, even when empty, only if it is an array of strings.
  const manifest: Record<string, string[]> = {};
  for (const type of ["extensions", "skills", "prompts", "themes"]) {
    const v = raw[type];
    if (Array.isArray(v) && v.every((e) => typeof e === "string")) manifest[type] = v;
  }
  // pi's hasManifestResourceFields: any declared field suppresses every conventional directory, whatever its type.
  const declared = Object.keys(manifest).length > 0;
  const resources: LazyPackage["resources"] = { skills: [], prompts: [], themes: [] };
  for (const type of ["skills", "prompts", "themes"] as const) {
    const paths = manifest[type];
    resources[type] = paths
      ? paths
          .filter((e) => !e.startsWith("!") && !e.startsWith("-"))
          .map((e) => resolve(dir, e.replace(/^\+/, "")))
          .filter((path) => existsSync(path))
      : !declared && existsSync(join(dir, type))
        ? [join(dir, type)]
        : [];
  }
  const list = manifest.extensions;
  if (Array.isArray(list) && list.length > 0) {
    // shortcut: no .gitignore awareness and no node_modules exclusion inside globs, upgrade if a package relies on either.
    const expand = (pattern: string) => globSync(pattern, { cwd: dir }).map((match) => join(dir, match));
    const entries = [
      ...new Set(list.filter((e) => typeof e === "string" && !/^[!+-]/.test(e)).flatMap(expand).flatMap(collect)),
    ];
    // `!` entries exclude the paths they match (pi's applyPatterns); `+`/`-` entries are not sources and are dropped.
    const excluded = new Set(list.filter((e) => typeof e === "string" && e.startsWith("!")).flatMap((e) => expand(e.slice(1))));
    return { entries: entries.filter((e) => !excluded.has(e)), resources };
  }
  if (!declared && existsSync(join(dir, "extensions"))) {
    return { entries: [...new Set(collect(join(dir, "extensions")))], resources };
  }
  return { entries: [], resources };
}

function collect(path: string): string[] {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.isFile()) return [path];
  return stat.isDirectory() ? autoDir(path) : [];
}

// pi's collectAutoExtensionEntries: a subdirectory is only resolved (nested manifest / index), never listed.
function autoDir(dir: string): string[] {
  const resolved = resolveEntries(dir);
  if (resolved) return resolved;
  const entries: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const path = join(dir, entry.name);
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      // Dirent types describe the link itself; pi classifies a link by its target and drops a broken one.
      try {
        const stat = statSync(path);
        isDir = stat.isDirectory();
        isFile = stat.isFile();
      } catch {
        continue;
      }
    }
    if (isFile && (entry.name.endsWith(".ts") || entry.name.endsWith(".js"))) entries.push(path);
    else if (isDir) entries.push(...(resolveEntries(path) ?? []));
  }
  return [...new Set(entries)];
}

function resolveEntries(dir: string): string[] | null {
  let ext: unknown;
  try {
    ext = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))?.pi?.extensions;
  } catch {
    // no readable package.json: fall through to index / directory discovery
  }
  // Validated like pi's readPiManifest: a mixed array is not a manifest, so fall through.
  if (Array.isArray(ext) && ext.every((e) => typeof e === "string") && ext.length > 0) {
    const entries = ext.map((e) => resolve(dir, e)).filter((path) => existsSync(path));
    if (entries.length > 0) return entries;
  }
  for (const index of ["index.ts", "index.js"]) {
    if (existsSync(join(dir, index))) return [join(dir, index)];
  }
  return null;
}
