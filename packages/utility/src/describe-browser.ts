/** The browser and its main version, such as `Chrome 143`, or undefined when the user agent names none we know. */
export function describeBrowser(userAgent: string): string | undefined {
  // Edge and Opera also say Chrome, and Chrome also says Safari, so the order decides.
  const known: [string, RegExp][] = [
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Edge", /Edg(?:A|iOS)?\/(\d+)/],
    ["Opera", /OPR\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+)[\d.]*.* Safari\//],
  ]
  for (const [name, pattern] of known) {
    const version = userAgent.match(pattern)?.[1]
    if (version) return `${name} ${version}`
  }
  return undefined
}
