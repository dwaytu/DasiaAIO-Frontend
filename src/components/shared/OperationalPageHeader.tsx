import { FC, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

interface OperationalPageHeaderProps {
  eyebrow: string
  title: string
  description: string
  icon?: LucideIcon
  actions?: ReactNode
  status?: ReactNode
}

const OperationalPageHeader: FC<OperationalPageHeaderProps> = ({
  eyebrow,
  title,
  description,
  icon: Icon,
  actions,
  status,
}) => {
  return (
    <header className="animate-section-enter border-b border-border-subtle pb-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {Icon ? (
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-info-border bg-info-bg text-info-text sm:h-10 sm:w-10">
              <Icon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
            </span>
          ) : null}
          <div className="min-w-0">
            <p className="soc-kicker">{eyebrow}</p>
            <h2 className="mt-1 text-xl font-bold leading-tight text-text-primary sm:text-2xl">{title}</h2>
            <p className="mt-1 max-w-3xl text-sm text-text-secondary">{description}</p>
            {status ? <div className="mt-3 flex flex-wrap items-center gap-2">{status}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto lg:justify-end" aria-label={`${title} actions`}>{actions}</div> : null}
      </div>
    </header>
  )
}

export default OperationalPageHeader
