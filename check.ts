import { offline } from "./update.ts";

// Read-only registry lookups behind "updates available": nothing is ever installed here, /lazy-update does that.
const REGISTRY = "https://registry.npmjs.org";

// pi-fastboot's encoding: the registry expects @scope%2Fname.
const encode = (name: string) => (name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name));

/**
 * `name current → latest` for every package whose latest differs from the installed version, in list order.
 * Packages without a known version are not asked about; failed responses, network errors and timeouts are skipped silently.
 */
export async function checkUpdates(
  packages: { name: string; version?: string }[],
  fetchImpl: typeof fetch | undefined = globalThis.fetch,
  timeoutMs = 5000,
): Promise<string[]> {
  if (offline()) return []; // pi's checkForAvailableUpdates: no request under PI_OFFLINE
  if (!fetchImpl) return [];
  const available = await Promise.all(
    packages.map(async ({ name, version }) => {
      if (!version) return;
      try {
        const res = await fetchImpl(`${REGISTRY}/${encode(name)}/latest`, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return;
        const { version: latest } = (await res.json()) as { version?: unknown };
        return typeof latest === "string" && latest !== version ? `${name} ${version} → ${latest}` : undefined;
      } catch {
        return;
      }
    }),
  );
  return available.filter((entry): entry is string => entry !== undefined);
}
