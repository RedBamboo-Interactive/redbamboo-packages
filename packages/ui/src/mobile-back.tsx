import { createContext, useContext, useLayoutEffect, useRef } from "react"
import { useUiEnvironment } from "./ui-environment"

export interface MobileBackTarget {
  kind: "detail" | "panel" | "overlay"
  close: () => void
}

type Register = (target: MobileBackTarget) => () => void

// The host owns browser history. Embedded views and secondary windows must
// never install handlers on their opener's navigation stack.
export const MobileBackContext = createContext<Register | null>(null)
export const MobileBackProvider = MobileBackContext.Provider

/** Mount before the layer's children so simultaneous opens register parent first. */
export function MobileBack({ kind, close }: MobileBackTarget) {
  const register = useContext(MobileBackContext)
  const owner = useUiEnvironment().window
  const latest = useRef(close)
  useLayoutEffect(() => { latest.current = close }, [close])
  useLayoutEffect(() => {
    if (!register || owner !== window) return
    return register({ kind, close: () => latest.current() })
  }, [register, owner, kind])
  return null
}
