import { FC } from 'react'
import type { OpsShift } from '../../hooks/useOpsShifts'
import { shiftStatusLabel, shiftStatusTone } from '../../utils/shiftRelief'
import AttendanceReviewAction from './AttendanceReviewAction'

interface TodaysShiftOperationsProps {
  shifts: OpsShift[]
  loading?: boolean
  error?: string
  lastUpdated?: string
  onAttendanceReviewed?: () => void
}

const normalizeStatus = (value: string | undefined): string => (value || 'scheduled').toLowerCase()
const manilaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' })

const TodaysShiftOperations: FC<TodaysShiftOperationsProps> = ({
  shifts,
  loading = false,
  error = '',
  lastUpdated,
  onAttendanceReviewed,
}) => {
  const today = manilaDate.format(new Date())
  const todaysShifts = shifts
    .filter((shift) => {
      const start = new Date(shift.start_time || shift.startTime || '')
      const end = new Date(shift.end_time || '')
      if (!Number.isFinite(start.getTime())) return false
      const startDate = manilaDate.format(start)
      return startDate === today || (startDate < today && Number.isFinite(end.getTime()) && manilaDate.format(end) >= today)
    })
    .sort((left, right) => Number(Boolean(right.missed_check_in)) - Number(Boolean(left.missed_check_in))
      || Number(Boolean(right.reviewable)) - Number(Boolean(left.reviewable)))
    .slice(0, 8)

  return (
    <section className="command-panel rounded border border-(--color-border) bg-(--color-surface)" aria-label="Today's shift operations">
      <div className="flex items-center justify-between border-b border-(--color-border) px-4 py-3">
        <div>
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-(--color-text)">Today's Shifts</p>
          <p className="font-mono text-[11px] text-(--color-muted-text)">Operational assignments and current guard status</p>
        </div>
        {lastUpdated && <span className="font-mono text-[11px] text-(--color-muted-text)">Updated {lastUpdated}</span>}
      </div>

      <div className="px-4 py-3" role="region" aria-live="polite">
        {loading && <p className="text-center font-mono text-xs text-(--color-muted-text)">Loading today's shifts...</p>}

        {!loading && error && (
          <p role="alert" className="text-center font-mono text-xs text-danger-text">
            {error}
          </p>
        )}

        {!loading && !error && todaysShifts.length === 0 && (
          <p className="text-center font-mono text-xs text-(--color-muted-text)">No shifts scheduled for today.</p>
        )}

        {!loading && !error && todaysShifts.length > 0 && (
          <ul className="space-y-2" role="list">
            {todaysShifts.map((shift, index) => {
              const guardName = shift.guard_name || shift.guard_username || 'Unassigned guard'
              const siteName = shift.client_site || shift.site_name || 'Unassigned site'
              const status = shift.missed_check_in && normalizeStatus(shift.status) === 'scheduled'
                ? 'missed_check_in'
                : normalizeStatus(shift.status)
              const statusLabel = shiftStatusLabel(status)
              const tone = shiftStatusTone(status)
              const startSource = shift.start_time || shift.startTime
              const timeLabel = startSource
                ? new Date(startSource).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Manila' })
                : 'TBD'

              return (
                <li key={shift.id || `${guardName}-${siteName}-${index}`} className="rounded-md border border-(--color-border)/60 bg-(--color-bg)/30 px-3 py-2 shadow-inner shadow-black/20 transition-colors hover:bg-(--color-surface-elevated)">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-semibold text-(--color-text)">{guardName}</p>
                      <p className="truncate font-mono text-[11px] text-(--color-muted-text)">{siteName}</p>
                    </div>
                    <div className="text-right">
                      <span className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[11px] uppercase ${tone}`}>
                        {statusLabel}
                      </span>
                      {shift.coverage_needed && <p className="mt-1 text-xs font-semibold text-warning-text">Coverage needed</p>}
                      <p className="mt-1 font-mono text-[11px] text-(--color-muted-text)">Start {timeLabel}</p>
                    </div>
                  </div>
                  {shift.reviewable && onAttendanceReviewed && (
                    <div className="mt-2">
                      <AttendanceReviewAction shiftId={shift.id} guardName={guardName} onSaved={onAttendanceReviewed} />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

export default TodaysShiftOperations
