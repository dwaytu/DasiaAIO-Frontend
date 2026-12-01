import { ReactNode, useEffect, useId, useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { registerBlockingOverlay } from '../../utils/blockingOverlay'

type SentinelModalSize = 'sm' | 'md' | 'lg'

interface SentinelModalProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  titleLang?: string
  children: ReactNode
  size?: SentinelModalSize
  dismissible?: boolean
  closeDisabled?: boolean
  initialFocusRef?: RefObject<HTMLElement>
  fitViewport?: boolean
}

const SIZE_CLASS: Record<SentinelModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

const SentinelModal = ({
  open,
  onClose,
  title,
  subtitle,
  titleLang,
  children,
  size = 'md',
  dismissible = true,
  closeDisabled = false,
  initialFocusRef,
  fitViewport = false,
}: SentinelModalProps) => {
  const titleId = useId()
  const subtitleId = useId()
  const panelRef = useRef<HTMLDivElement | null>(null)
  const backdropRef = useRef<HTMLDivElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const previousActiveElementRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = () => {
      if (!closeDisabled) onClose()
    }
  }, [onClose, closeDisabled])

  const requestClose = () => onCloseRef.current()

  useEffect(() => {
    const backdrop = backdropRef.current
    if (!open || !backdrop) return

    const getFocusableElements = () => {
      if (!panelRef.current) return []
      return Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
          (element.checkVisibility?.({ visibilityProperty: true }) ?? true),
      )
    }

    previousActiveElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initialFocus = initialFocusRef?.current ?? closeButtonRef.current
    initialFocus?.focus()
    if (document.activeElement !== initialFocus) {
      getFocusableElements()[0]?.focus()
    }
    if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus()
    }
    const overlay = registerBlockingOverlay(backdrop)

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!overlay.isTopmost() || event.defaultPrevented) return

      if (dismissible && event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }

      if (event.key !== 'Tab') return

      const focusableElements = getFocusableElements()
      if (focusableElements.length === 0) {
        event.preventDefault()
        panelRef.current?.focus()
        return
      }

      const firstElement = focusableElements[0]
      const lastElement = focusableElements[focusableElements.length - 1]

      if (!focusableElements.includes(document.activeElement as HTMLElement)) {
        event.preventDefault()
        const nextElement = event.shiftKey ? lastElement : firstElement
        nextElement.focus()
      } else if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault()
        lastElement.focus()
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault()
        firstElement.focus()
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const wasTopmost = overlay.isTopmost()
      overlay.release()
      if (!wasTopmost) return
      const trigger = previousActiveElementRef.current
      const target = trigger && trigger !== document.body && trigger.isConnected && !trigger.closest('[inert], [hidden], [aria-hidden="true"]') && (trigger.checkVisibility?.({ visibilityProperty: true }) ?? true)
        ? trigger
        : document.getElementById('maincontent')
      if (!target?.closest('[inert]')) target?.focus()
    }
  }, [dismissible, initialFocusRef, open])

  if (!open) {
    return null
  }

  return createPortal(
    <div ref={backdropRef} className="soc-modal-backdrop" onClick={dismissible ? requestClose : undefined}>
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`soc-modal-panel soc-modal-surface mx-1 flex w-full flex-col ${fitViewport ? 'max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))]' : 'max-h-[85dvh]'} ${SIZE_CLASS[size]} border border-border-elevated shadow-2xl sm:mx-4`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 sm:px-6 sm:py-4">
          <div lang={titleLang}>
            <h2 id={titleId} className="soc-section-title">{title}</h2>
            {subtitle && <p id={subtitleId} className="mt-1 text-sm text-text-secondary">{subtitle}</p>}
          </div>
          {dismissible ? (
            <button
              type="button"
              ref={closeButtonRef}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring) disabled:opacity-50"
              onClick={requestClose}
              disabled={closeDisabled}
              aria-label="Close dialog"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

export default SentinelModal
