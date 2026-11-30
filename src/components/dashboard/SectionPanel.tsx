import { FC, ReactNode, useId, useState } from 'react'
import DisclosureArrow from '../shared/DisclosureArrow'

interface SectionPanelProps {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  icon?: ReactNode
  collapsible?: boolean
  defaultCollapsed?: boolean
}

const SectionPanel: FC<SectionPanelProps> = ({ title, subtitle, actions, children, icon, collapsible = false, defaultCollapsed = false }) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const headingId = useId()
  const contentId = useId()

  return (
    <section className="animate-section-enter command-panel soc-panel-pad w-full" aria-labelledby={headingId}>
      <div className="mb-4 flex flex-col gap-3 border-b border-border-subtle pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          {icon && <div className="mt-0.5 shrink-0 rounded-md bg-surface-elevated p-2 text-text-secondary" aria-hidden="true">{icon}</div>}
          <div>
            <h2 id={headingId} className="soc-section-title">{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-text-secondary">{subtitle}</p>}
          </div>
        </div>
        {(actions || collapsible) && <div className="flex flex-wrap items-center gap-2">
          {actions && <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`${title} actions`}>{actions}</div>}
          {collapsible && (
            <button
              type="button"
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border-subtle bg-surface text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              onClick={() => setCollapsed((prev) => !prev)}
              aria-expanded={!collapsed}
              aria-controls={contentId}
              aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
            >
              <DisclosureArrow expanded={!collapsed} />
            </button>
          )}
        </div>}
      </div>
      <div id={contentId} hidden={collapsed} className="space-y-4">{!collapsed && children}</div>
    </section>
  )
}

export default SectionPanel
