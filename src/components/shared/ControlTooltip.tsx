import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export default function ControlTooltip({ text, children }: { text: string; children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const leaveTimer = useRef<number>()
  const hasKeyboardFocus = useRef(false)
  const pointerInside = useRef(false)
  const [position, setPosition] = useState<{ x: number; y: number; above: boolean } | null>(null)

  const cancelHide = () => window.clearTimeout(leaveTimer.current)
  const show = () => {
    cancelHide()
    const rect = anchor.current?.getBoundingClientRect()
    if (!rect) return
    const above = rect.top >= 72
    const inset = Math.min(112, window.innerWidth / 2)
    setPosition({
      x: Math.max(inset, Math.min(window.innerWidth - inset, rect.left + rect.width / 2)),
      y: above ? rect.top - 4 : rect.bottom + 4,
      above,
    })
  }
  const hideSoon = () => {
    cancelHide()
    leaveTimer.current = window.setTimeout(() => {
      if (!hasKeyboardFocus.current && !pointerInside.current) setPosition(null)
    }, 140)
  }
  const onPointerLeave = () => {
    pointerInside.current = false
    hideSoon()
  }

  useEffect(() => {
    if (!position) return
    const close = () => setPosition(null)
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      close()
      const activeDialog = document.activeElement?.closest('[aria-modal="true"]')
      if (activeDialog && !activeDialog.contains(anchor.current)) return
      if (!hasKeyboardFocus.current && !pointerInside.current) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onEscape, true)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('keydown', onEscape, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [position])
  useEffect(() => () => window.clearTimeout(leaveTimer.current), [])

  return (
    <span
      ref={anchor}
      className="inline-flex max-w-full"
      onPointerEnter={(event) => {
        if (event.pointerType === 'touch') return
        pointerInside.current = true
        show()
      }}
      onPointerLeave={onPointerLeave}
      onPointerDown={() => { cancelHide(); setPosition(null) }}
      onClick={() => { cancelHide(); setPosition(null) }}
      onFocus={(event) => {
        hasKeyboardFocus.current = event.target.matches(':focus-visible')
        if (hasKeyboardFocus.current) show()
      }}
      onBlur={() => {
        hasKeyboardFocus.current = false
        if (!pointerInside.current) {
          cancelHide()
          setPosition(null)
        }
      }}
    >
      {children}
      {position && createPortal(
        <span
          aria-hidden="true"
          className="soc-control-tooltip"
          style={{ left: position.x, top: position.y, transform: position.above ? 'translate(-50%, -100%)' : 'translateX(-50%)' }}
          onPointerEnter={() => { pointerInside.current = true; cancelHide() }}
          onPointerLeave={onPointerLeave}
        >
          {text}
        </span>,
        document.body,
      )}
    </span>
  )
}
