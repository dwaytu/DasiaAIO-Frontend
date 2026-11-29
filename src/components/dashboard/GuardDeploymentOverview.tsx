import { FC } from 'react'
import { shiftStatusLabel, shiftStatusTone } from '../../utils/shiftRelief'

interface GuardDeploymentOverviewProps {
  shifts: any[]
}

const GuardDeploymentOverview: FC<GuardDeploymentOverviewProps> = ({ shifts }) => {
  const deployed = shifts.filter((shift) => shift.status === 'in_progress')
  const scheduled = shifts.filter((shift) => shift.status === 'scheduled')
  const absent = shifts.filter((shift) => shift.status === 'absent' || shift.status === 'no_show')

  return (
    <section className="command-panel soc-panel-pad" aria-label="Guard deployment overview">
      <div className="mb-4 border-b border-border-subtle pb-3">
        <h3 className="text-base font-bold uppercase tracking-wide text-text-primary">Guard Deployment Overview</h3>
        <p className="text-xs uppercase tracking-[0.16em] text-text-tertiary">Current shift assignments and callout availability</p>
      </div>

      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        <div className="rounded border border-success-border bg-success-bg p-2 sm:p-3">
          <p className="text-xs font-semibold text-success-text">Deployed</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-text-primary">{deployed.length}</p>
        </div>
        <div className="rounded border border-info-border bg-info-bg p-2 sm:p-3">
          <p className="text-xs font-semibold text-info-text">Scheduled</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-text-primary">{scheduled.length}</p>
        </div>
        <div className="rounded border border-danger-border bg-danger-bg p-2 sm:p-3">
          <p className="text-xs font-semibold text-danger-text">Absent</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-text-primary">{absent.length}</p>
        </div>
      </div>

      <div className="mt-3 max-h-64 overflow-y-auto rounded border border-border-subtle md:max-h-44" role="region" aria-label="Deployment records" tabIndex={shifts.length > 0 ? 0 : undefined}>
        <table role="table" className="block w-full md:table">
          <thead role="rowgroup" className="sr-only md:not-sr-only md:sticky md:top-0 md:z-10 md:bg-surface-elevated">
            <tr>
              <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">Guard</th>
              <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">Site</th>
              <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">Status</th>
              <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">Callout</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="block md:table-row-group">
            {shifts.slice(0, 8).map((shift, index) => (
              <tr key={shift.id || index} role="row" className="grid grid-cols-2 gap-x-2 gap-y-1 border-b border-border-subtle p-2.5 last:border-0 md:table-row md:hover:bg-surface-hover/60">
                <td role="cell" className="col-span-2 text-sm font-semibold wrap-anywhere text-text-primary md:px-3 md:py-2">{shift.guard_name || shift.guard_username || 'Unknown guard'}</td>
                <td role="cell" className="col-span-2 text-sm wrap-anywhere text-text-secondary md:px-3 md:py-2">{shift.client_site || 'Unassigned site'}</td>
                <td role="cell" className="min-w-0 md:px-3 md:py-2">
                  <span className={`max-w-full whitespace-normal wrap-anywhere ${shiftStatusTone(shift.status)}`}>{shift.status ? shiftStatusLabel(shift.status) : 'Status unavailable'}</span>
                </td>
                <td role="cell" className="text-xs text-text-secondary md:px-3 md:py-2 md:text-sm">
                  <span aria-hidden="true" className="block text-xs font-medium md:hidden">Callout</span>
                  {shift.availability_available === undefined ? 'Not reported'
                    : shift.availability_available === false ? 'Unavailable' : 'Available'}
                </td>
              </tr>
            ))}
            {shifts.length === 0 && (
              <tr role="row">
                <td role="cell" className="px-3 py-4 text-sm text-text-secondary" colSpan={4}>No deployment records available.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default GuardDeploymentOverview
