import { FC, ReactNode } from 'react'

interface SectionHeaderProps {
  id?: string
  title: string
  subtitle?: string
  actions?: ReactNode
}

const SectionHeader: FC<SectionHeaderProps> = ({ id, title, subtitle, actions }) => {
  return (
    <header className="mb-4 flex flex-col gap-3 border-b border-border-subtle pb-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 id={id} className="soc-section-title">{title}</h2>
        {subtitle ? <p className="soc-body mt-1 text-text-secondary">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{actions}</div> : null}
    </header>
  )
}

export default SectionHeader
