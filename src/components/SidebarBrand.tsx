import { FC, useId } from 'react'
import SentinelLogo from './SentinelLogo'

type SystemStatus = 'operational' | 'degraded' | 'critical'

interface SidebarBrandProps {
  onClick?: () => void
  compact?: boolean
  status?: SystemStatus
}

const statusClass: Record<SystemStatus, string> = {
  operational: 'status-light-success',
  degraded: 'status-light-warning',
  critical: 'status-light-danger',
}

const SidebarBrand: FC<SidebarBrandProps> = ({ onClick, compact = false, status }) => {
  const statusId = useId()
  const contents = (
    <>
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center text-info-text">
        <SentinelLogo size={38} variant="IconOnly" animated />
      </span>

      <span className={`min-w-0 items-center gap-2.5 ${compact ? 'inline-flex lg:hidden' : 'inline-flex'}`}>
        <span className="truncate text-xl font-bold uppercase tracking-[0.15em] text-text-primary">SENTINEL</span>
        {status && <span
          className={`status-light h-2.5 w-2.5 shrink-0 ${statusClass[status]}`}
          aria-hidden="true"
        />}
      </span>
      {status && <span id={statusId} className="sr-only">System {status}</span>}
    </>
  )
  const brandClass = 'inline-flex min-h-12 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left'
  return onClick ? (
    <button type="button" onClick={onClick} className={`${brandClass} cursor-pointer`} aria-label="SENTINEL — Go to dashboard" aria-describedby={status ? statusId : undefined}>
      {contents}
    </button>
  ) : <div className={brandClass}>{contents}</div>
}

export default SidebarBrand
