import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

// Plugins share this package with `import: false` and use the host's copy. Module Federation's
// Vite plugin (1.17.x up to 1.20.0) finds the named exports by scanning this entry with a regex.
// A trailing comma in an `export { ... }` list yields an empty specifier, the scan is marked
// incomplete, and every plugin build fails with MISSING_EXPORT. Keep the entry lists comma-free.
test("entry export lists stay detectable by federated plugin builds", () => {
  const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8")
  const offending = [...source.matchAll(/export\s*\{([^}]+)\}/g)]
    .filter(match => match[1].split(",").some(specifier => !specifier.trim()))
    .map(match => match[0].replace(/\s+/g, " ").slice(0, 80))
  assert.deepEqual(offending, [], "Remove the trailing comma from these export lists")
})
