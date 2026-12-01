import { AlarmClock, CalendarClock, CalendarX, Check, CircleHelp, Clock, ListMinus, LogOut, Play, ShieldAlert, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { shiftStatusLabel, shiftStatusTone } from '../../utils/shiftRelief'

const statusIcons: Record<string, LucideIcon> = {
  scheduled: CalendarClock,
  awaiting_check_in: Clock,
  missed_check_in: AlarmClock,
  attendance_unverified: CircleHelp,
  in_progress: Play,
  completed: Check,
  absent: X,
  no_show: X,
  cancelled: CalendarX,
  canceled: CalendarX,
  partial_shift_worked: ListMinus,
  authorized_early_release: LogOut,
  emergency_departure: ShieldAlert,
  early_checkout_review: TriangleAlert,
}
export default function ShiftStatusBadge({ status = 'scheduled' }: { status?: string }) {
  const Icon = statusIcons[status] ?? CircleHelp
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-snug ${shiftStatusTone(status)}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="wrap-anywhere">{shiftStatusLabel(status)}</span>
    </span>
  )
}
