import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

// pi captures npm's output too; only the tail is kept, for the error.
const STDERR_TAIL = 2000;

export type NpmRunner = (command: string[], cwd: string) => Promise<{ code: number; stderr: string }>;

// pi's isOfflineModeEnabled: PI_OFFLINE counts as set when its value is 1, true or yes (case-insensitive); every update check and install is then skipped.
export const offline = (): boolean => {
  const value = process.env.PI_OFFLINE?.toLowerCase();
  return value === "1" || value === "true" || value === "yes";
};

/**
 * `/lazy-update`: pi's own npm call for the lazy list (package-manager.js updateNpmBatch → installNpmBatch → getNpmInstallArgs).
 * The sources are unversioned, so every package is installed as `name@latest`; the installed versions are re-read afterwards
 * to report what moved. Returns the toast text; rejects with the stderr tail when npm exits non-zero.
 */
export async function updateLazy(
  packages: { name: string; version?: string }[],
  agentDir: string,
  run: NpmRunner = runNpm,
  npmCommand: string[] = ["npm"],
): Promise<string> {
  if (offline()) return "nothing to update (offline mode: PI_OFFLINE)";
  if (packages.length === 0) return "nothing to update";
  // pi's getNpmCommand: an empty first entry is a configuration error, thrown before anything is spawned.
  if (!npmCommand[0]) throw new Error("Invalid npmCommand: first array entry must be a non-empty command");
  const npmRoot = join(agentDir, "npm");
  // pi's getNpmInstallArgs: npm writes broken nested package-lock.json paths when --prefix goes through a symlink.
  const installRoot = existsSync(npmRoot) ? realpathSync(npmRoot) : npmRoot;
  // pi's npm case: --legacy-peer-deps keeps stale auto-installed pi peers from blocking the update (--no-audit because an audit fix would undo it).
  const { code, stderr } = await run(
    [
      ...npmCommand,
      "install",
      ...packages.map((p) => `${p.name}@latest`),
      "--prefix",
      installRoot,
      "--legacy-peer-deps",
      "--no-audit",
      "--no-fund",
    ],
    installRoot,
  );
  if (code !== 0) {
    const tail = stderr.trim();
    throw new Error(`npm install failed with code ${code}${tail ? `: ${tail}` : ""}`);
  }
  const updated = packages.flatMap((p) => {
    const after = installedVersion(agentDir, p.name);
    return after !== undefined && after !== p.version ? [`${p.name} ${p.version ?? "unknown"} → ${after}`] : [];
  });
  return updated.length > 0 ? `updated: ${updated.join(", ")} — /reload to apply` : "nothing to update";
}

// pi's runCommandCaptured shape: nothing reaches the terminal, and only the tail of stderr is kept.
function runNpm(command: string[], cwd: string): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), { cwd, stdio: ["ignore", "ignore", "pipe"], shell: false });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
    });
    child.on("error", reject); // e.g. ENOENT: npm is not on PATH
    child.on("close", (code) => resolve({ code: code ?? 1, stderr })); // close, not exit: the stderr pipe has flushed; a signal-killed child (null) counts as a failure
  });
}

// The same manifest plan.ts read the previous version from, read again after the run.
const installedVersion = (agentDir: string, name: string): string | undefined => {
  try {
    const version: unknown = JSON.parse(readFileSync(join(agentDir, "npm", "node_modules", ...name.split("/"), "package.json"), "utf8"))?.version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined; // gone after the run: nothing to report for it
  }
};
