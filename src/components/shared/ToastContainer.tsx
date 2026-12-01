import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { useUI } from '../../hooks/useUI'
import type { Toast } from '../../context/UIContext'

const ICON: Record<Toast['type'], typeof Info> = {
  error: AlertCircle,
  warning: AlertTriangle,
  success: CheckCircle2,
  info: Info,
}

const BG: Record<Toast['type'], string> = {
  error: '[--toast-tint:var(--color-danger-bg)]',
  warning: '[--toast-tint:var(--color-warning-bg)]',
  success: '[--toast-tint:var(--color-success-bg)]',
  info: '[--toast-tint:var(--color-info-bg)]',
}

const BORDER: Record<Toast['type'], string> = {
  error: 'border-danger-border',
  warning: 'border-warning-border',
  success: 'border-success-border',
  info: 'border-info-border',
}

const ICON_COLOR: Record<Toast['type'], string> = {
  error: 'text-danger-text',
  warning: 'text-warning-text',
  success: 'text-success-text',
  info: 'text-info-text',
}

const MAX_VISIBLE = 3

export default function ToastContainer({ inline = false }: { inline?: boolean }) {
  const { toasts, removeToast } = useUI()
  const visible: Toast[] = toasts.slice(inline ? -1 : -MAX_VISIBLE).reverse()
  const isUrgent = (toast: Toast) => toast.type === 'error' || toast.type === 'warning'

  return (
    <>
      <div aria-live="polite" aria-relevant="additions" className="sr-only">
        {visible.filter((toast) => !isUrgent(toast)).map((toast) => <p key={toast.id}>{toast.message}</p>)}
      </div>
      <div aria-live="assertive" aria-relevant="additions" className="sr-only">
        {visible.filter(isUrgent).map((toast) => <p key={toast.id}>{toast.message}</p>)}
      </div>
      {visible.length > 0 && (
    <div
      role="region"
      aria-label="Notifications"
      className={inline
        ? 'mx-auto w-full max-w-5xl shrink-0 px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom,0px))]'
        : 'pointer-events-none fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] left-[calc(0.75rem+env(safe-area-inset-left,0px))] right-[calc(0.75rem+env(safe-area-inset-right,0px))] z-(--z-toast) flex flex-col gap-2 md:bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))] md:left-auto md:right-[calc(1rem+env(safe-area-inset-right,0px))] md:w-[min(24rem,calc(100vw-2rem))]'}
    >
      {visible.map((toast) => {
        const Icon = ICON[toast.type]

        return (
          <div
            key={toast.id}
            data-toast-id={toast.id}
            className={`soc-toast pointer-events-auto relative flex w-full min-w-0 max-w-[24rem] items-start gap-3 overflow-hidden rounded-lg border px-3 py-3 pr-12 text-text-primary shadow-lg animate-notification-enter ${BG[toast.type]} ${BORDER[toast.type]}`}
          >
            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${ICON_COLOR[toast.type]}`} aria-hidden="true" />

            <p className={`min-w-0 flex-1 wrap-anywhere text-sm leading-snug ${inline ? 'max-h-16 overflow-y-auto' : ''}`}>{toast.message}</p>

            <button
              type="button"
              onClick={(event) => {
                const control = event.currentTarget
                if (document.activeElement === control) {
                  const holder = control.closest('[data-toast-id]')
                  const adjacent = holder?.nextElementSibling ?? holder?.previousElementSibling
                  const fallback = adjacent?.querySelector<HTMLButtonElement>('button') ?? document.getElementById('maincontent')
                  fallback?.focus({ preventScroll: true })
                }
                removeToast(toast.id)
              }}
              aria-label="Dismiss notification"
              title="Dismiss notification"
              className="absolute right-1 top-1 flex min-h-11 min-w-11 items-center justify-center rounded text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--color-focus-ring)"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </div>
      )}
    </>
  )
}
