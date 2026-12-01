import { FC, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

interface OperationalPageHeaderProps {
  headingAs?: 'h1' | 'h2'
  eyebrow?: string
  title: string
  description: string
  icon?: LucideIcon
  actions?: ReactNode
  status?: ReactNode
}

const OperationalPageHeader: FC<OperationalPageHeaderProps> = ({
  headingAs: Heading = 'h2',
  eyebrow,
  title,
  description,
  icon: Icon,
  actions,
  status,
}) => {
  return (
    <header className="animate-section-enter border-b border-border-subtle pb-4 sm:pb-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {Icon ? (
            <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-bg text-accent-text sm:inline-flex">
              <Icon className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
            </span>
          ) : null}
          <div className="min-w-0">
            {eyebrow ? <p className="soc-label mb-1">{eyebrow}</p> : null}
            <Heading className="soc-page-title">{title}</Heading>
            <p className="soc-page-description mt-1 max-w-3xl">{description}</p>
            {status ? <div className="mt-3 flex flex-wrap items-center gap-2">{status}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 md:shrink-0 md:justify-end" role="group" aria-label={`${title} actions`}>{actions}</div> : null}
      </div>
    </header>
  )
}

export default OperationalPageHeader
