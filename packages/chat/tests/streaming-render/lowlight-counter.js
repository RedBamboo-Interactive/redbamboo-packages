// Stands in for `lowlight` in the streaming-render fixture: the same package, counting how many
// instances (each one compiles its grammars again) the page creates.
import * as real from "lowlight"
export * from "lowlight"
export function createLowlight(...args) {
  window.__lowlightCreated = (window.__lowlightCreated || 0) + 1
  return real.createLowlight(...args)
}
