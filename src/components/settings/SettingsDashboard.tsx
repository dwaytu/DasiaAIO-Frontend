import { FC, ReactNode } from 'react'

type SettingsDashboardProps = {
  title: string
  description: string
  children: ReactNode
  compact?: boolean
}

export const SettingsDashboard: FC<SettingsDashboardProps> = ({ title, description, children, compact = false }) => (
  <div className={compact ? 'space-y-3' : 'mx-auto max-w-5xl space-y-4 sm:space-y-5'}>
    {compact ? null : (
      <section className="soc-surface p-4 md:p-6">
        <h1 className="soc-page-title">{title}</h1>
        <p className="mt-1 text-sm text-text-secondary">{description}</p>
      </section>
    )}
    {children}
  </div>
)

export default SettingsDashboard
