import test from "node:test";
import assert from "node:assert/strict";
import { checkUpdates } from "../check.ts";

// A fake fetch: these tests never touch the network. A URL with no entry rejects, as a network error would.
function fakeFetch(responses: Record<string, { ok: boolean; version?: string }>) {
  const urls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    urls.push(url);
    const response = responses[url];
    if (!response) throw new Error("network error");
    return { ok: response.ok, json: async () => ({ version: response.version }) };
  }) as unknown as typeof fetch;
  return { urls, fetchImpl };
}

const LATEST = (name: string) => `https://registry.npmjs.org/${name}/latest`;

test("lists packages whose latest is newer, as name current → latest", async () => {
  const { fetchImpl } = fakeFetch({ [LATEST("a")]: { ok: true, version: "1.1.0" }, [LATEST("b")]: { ok: true, version: "2.0.0" } });
  assert.deepEqual(await checkUpdates([{ name: "a", version: "1.0.0" }, { name: "b", version: "2.0.0" }], fetchImpl), ["a 1.0.0 → 1.1.0"]);
});

test("encodes scoped names like the registry expects", async () => {
  const { urls, fetchImpl } = fakeFetch({ "https://registry.npmjs.org/@scope%2Fpkg/latest": { ok: true, version: "2.0.0" } });
  assert.deepEqual(await checkUpdates([{ name: "@scope/pkg", version: "1.0.0" }], fetchImpl), ["@scope/pkg 1.0.0 → 2.0.0"]);
  assert.deepEqual(urls, ["https://registry.npmjs.org/@scope%2Fpkg/latest"]);
});

test("skips packages without a version, failed responses and network errors", async () => {
  const { urls, fetchImpl } = fakeFetch({ [LATEST("b")]: { ok: false } }); // c has no entry: its fetch rejects
  assert.deepEqual(await checkUpdates([{ name: "a" }, { name: "b", version: "2.0.0" }, { name: "c", version: "3.0.0" }], fetchImpl), []);
  assert.deepEqual(urls, [LATEST("b"), LATEST("c")]); // a has no version: not even asked
});

test("no fetch available means no check", async () => {
  // Old Node has no global fetch, so the default fetchImpl is undefined too; a literal undefined argument would fall back to that default.
  const g = globalThis as { fetch?: typeof fetch };
  const realFetch = g.fetch;
  g.fetch = undefined;
  try {
    assert.deepEqual(await checkUpdates([{ name: "a", version: "1.0.0" }]), []);
  } finally {
    g.fetch = realFetch;
  }
});

test("PI_OFFLINE skips the check before any request", async () => {
  const responses = { [LATEST("a")]: { ok: true, version: "1.1.0" } }; // a newer a exists: only the offline mode hides it
  const packages = [{ name: "a", version: "1.0.0" }];
  const previous = process.env.PI_OFFLINE;
  try {
    for (const value of ["1", "TRUE"]) { // pi's isOfflineModeEnabled: 1, true or yes, case-insensitive
      const { urls, fetchImpl } = fakeFetch(responses);
      process.env.PI_OFFLINE = value;
      assert.deepEqual(await checkUpdates(packages, fetchImpl), []);
      assert.deepEqual(urls, []); // not even asked
    }
    process.env.PI_OFFLINE = "0"; // any other value is not one of pi's: the check still runs
    assert.deepEqual(await checkUpdates(packages, fakeFetch(responses).fetchImpl), ["a 1.0.0 → 1.1.0"]);
  } finally {
    if (previous === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = previous;
  }
});
