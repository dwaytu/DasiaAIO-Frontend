import type { ReactNode } from 'react'

interface CompactRecordProps {
  title: ReactNode
  status?: ReactNode
  fields: { label: string; value: ReactNode }[]
  children?: ReactNode
  actions?: ReactNode
}

export default function CompactRecord({ title, status, fields, children, actions }: CompactRecordProps) {
  return (
    <li className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 font-semibold wrap-anywhere text-text-primary">{title}</p>
        {status}
      </div>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm min-[360px]:grid-cols-2">
        {fields.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-text-secondary">{label}</dt>
            <dd className="wrap-anywhere text-text-primary">{value}</dd>
          </div>
        ))}
      </dl>
      {children}
      {actions && <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">{actions}</div>}
    </li>
  )
}
