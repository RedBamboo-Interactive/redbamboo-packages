export interface DockDropCandidate<Target> {
  target: Target
  hit: DockRect
  preview: DockRect
  label: string
}

export interface DockRect {
  left: number
  top: number
  width: number
  height: number
}

export function findDockDropCandidate<Target>(candidates: readonly DockDropCandidate<Target>[], x: number, y: number): DockDropCandidate<Target> | null {
  return candidates.find(({ hit }) => x >= hit.left && x <= hit.left + hit.width && y >= hit.top && y <= hit.top + hit.height) ?? null
}
