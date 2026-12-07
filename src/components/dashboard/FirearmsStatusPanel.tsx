import { FC } from 'react'

interface FirearmsStatusPanelProps {
  firearms: any[]
  loading?: boolean
  error?: string
}

const FirearmsStatusPanel: FC<FirearmsStatusPanelProps> = ({
  firearms,
  loading = false,
  error = '',
}) => {
  const issued = firearms.filter((item) => item.status === 'issued').length
  const maintenance = firearms.filter((item) => item.status === 'maintenance').length
  const available = Math.max(firearms.length - issued - maintenance, 0)

  return (
    <section className="command-panel soc-panel-pad flex h-[28rem] min-h-0 flex-col md:h-[32rem]" aria-label="Firearms status">
      <div className="mb-3 border-b border-border-subtle pb-3">
        <h3 className="soc-section-title">Firearms Status</h3>
      </div>

      <div className="soc-scroll-hidden min-h-0 flex-1 space-y-3 overflow-y-auto pr-1" aria-live="polite">
        <div className="grid grid-cols-3 gap-2">
          <div className="soc-status-success flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">Available</p>
            <p className="text-base font-bold tabular-nums">{available}</p>
          </div>
          <div className="soc-status-info flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">Issued</p>
            <p className="text-base font-bold tabular-nums">{issued}</p>
          </div>
          <div className="soc-status-warning flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">Maint.</p>
            <p className="text-base font-bold tabular-nums">{maintenance}</p>
          </div>
        </div>

        {loading && <p className="text-center text-sm text-text-secondary">Loading firearms…</p>}

        {!loading && error && (
          <p role="alert" className="text-center text-sm text-danger-text">
            {error}
          </p>
        )}

        {!loading && !error && firearms.length === 0 && (
          <p className="text-center text-sm text-text-secondary">No firearms recorded.</p>
        )}

        {!loading && !error && firearms.length > 0 && (
          <ul className="space-y-2" role="list">
            {firearms.slice(0, 6).map((item, index) => {
              const serial = item.serial_number || item.serialNumber || `Asset ${index + 1}`
              const weaponType = item.weapon_type || item.type || 'Firearm'
              const status = item.status || 'available'

              return (
                <li key={item.id || `${serial}-${index}`} className="rounded-md border border-border bg-surface px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 wrap-anywhere">
                      <p className="text-sm font-semibold text-text-primary">{serial}</p>
                      <p className="text-sm text-text-secondary">{weaponType}</p>
                    </div>
                    <span className="soc-chip status-neutral wrap-anywhere capitalize">
                      {status}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

export default FirearmsStatusPanel
