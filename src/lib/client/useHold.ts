// Press and hold on a row. A finger that moves is scrolling or swiping, not holding, and the click that ends a hold
// is not a tap.
import { useEffect, useRef, type PointerEvent, type MouseEvent } from 'react'

const HOLD_MS = 450
const SLACK_PX = 10

export function useHold() {
  const at = useRef<{ timer?: number; x: number; y: number; held: boolean }>({ x: 0, y: 0, held: false })
  const cancel = () => window.clearTimeout(at.current.timer)
  useEffect(() => cancel, [])
  return {
    /** `onHold` null: no holding here, but a new press still forgets a hold whose click never came. */
    bind: (onHold: (() => void) | null) => ({
      onPointerDown: (e: PointerEvent) => {
        if (e.button !== 0) return
        cancel()
        at.current = { x: e.clientX, y: e.clientY, held: false }
        if (!onHold) return
        at.current.timer = window.setTimeout(() => {
          at.current.held = true
          onHold()
        }, HOLD_MS)
      },
      onPointerMove: (e: PointerEvent) => {
        if (Math.hypot(e.clientX - at.current.x, e.clientY - at.current.y) > SLACK_PX) cancel()
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      // a long press would open the browser's own menu
      onContextMenu: (e: MouseEvent) => e.preventDefault(),
    }),
    /** True once, for the click that follows a hold. */
    wasHold: () => {
      const held = at.current.held
      at.current.held = false
      return held
    },
  }
}
