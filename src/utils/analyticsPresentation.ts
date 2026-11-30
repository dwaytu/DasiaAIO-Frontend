import { excelManilaDate, EXCEL_DATE, EXCEL_DECIMAL, EXCEL_PERCENT, type WorkbookSheet } from './spreadsheetWorkbook'

export interface AnalyticsData {
  overview: {
    total_guards: number
    active_guards: number
    total_missions: number
    completed_missions: number
    active_missions: number
    total_firearms: number
    allocated_firearms: number
    total_vehicles: number
    deployed_vehicles: number
  }
  performance_metrics: {
    mission_completion_rate: number
    average_mission_duration: number
    guard_attendance_rate: number
    firearm_availability_rate: number
    vehicle_utilization_rate: number
  }
  resource_utilization: {
    firearms_in_use: number
    firearms_available: number
    firearms_unavailable: number
    firearms_custody_review?: number
    firearms_maintenance?: number
    vehicles_deployed: number
    vehicles_available: number
    vehicles_unavailable: number
    guards_on_duty: number
    guards_available: number
    guards_unavailable?: number
  }
  mission_stats: {
    total_missions_this_month: number
    completed_missions_this_month: number
    pending_missions: number
    average_guards_per_mission: number
    average_duration_hours: number
  }
  attendance_analytics: {
    period_days: number
    total_scheduled_shifts: number
    attended_shifts: number
    completed_shifts?: number
    partial_shifts?: number
    authorized_early_releases?: number
    unresolved_shifts?: number
    on_time_check_ins: number
    late_check_ins: number
    no_shows: number
    attendance_rate: number
  }
  attendance_trend: Array<{
    date: string
    scheduled_shifts: number
    attended_shifts: number
    late_check_ins: number
    no_shows: number
    completed_shifts?: number
    partial_shifts?: number
    authorized_early_releases?: number
    unresolved_shifts?: number
    on_time_check_ins?: number
  }>
  evaluation_analytics?: {
    period_days: number
    total_evaluations: number
    guards_evaluated: number
    average_rating: number
    low_rating_count: number
    rating_distribution: Array<{
      rating: number
      count: number
    }>
  }
  evaluation_trend?: Array<{
    date: string
    average_rating: number
    evaluation_count: number
  }>
}

export interface PerformanceExportRow {
  guardName: string
  totalShifts: number
  attendedShifts: number
  attendanceRate: number
  lateCheckIns: number
  completedShifts: number
  noShows: number
  incidentReportsSubmitted: number
  averageClientRating: number
  evaluationCount: number
  meritScore: number
  replacementFrequency: number
  shiftsReplaced?: number
  partialShifts?: number
  authorizedEarlyReleases?: number
  unresolvedShifts?: number
}

export function resolveUnavailable(total: number, available: number, reported?: number): number {
  if (typeof reported === 'number' && Number.isFinite(reported)) {
    return Math.max(0, reported)
  }
  return Math.max(0, total - available)
}

export function calculateAttendanceRate(attended: number, noShows: number): number | null {
  const assessed = attended + noShows
  return assessed > 0 ? Math.round(attended * 1000 / assessed) / 10 : null
}

export function analyticsWorkbookSheets(data: AnalyticsData, periodDays: number, loadedAt: number, stale: boolean): WorkbookSheet[] {
  const context = 'Last ' + periodDays + ' days for attendance and evaluations | Data loaded ' + new Date(loadedAt).toISOString() + ' (UTC)' + (stale ? ' | Latest refresh failed' : '')
  const summaryRows: (string | number | undefined)[][] = []

  const addMetrics = (section: string, metrics: Record<string, number | undefined>) => {
    for (const [metric, value] of Object.entries(metrics)) {
      if (!/^[a-z][a-z_]*$/.test(metric)) continue
      const unit = metric.endsWith('_rate') ? '%'
        : metric.endsWith('_hours') || metric === 'average_mission_duration' ? 'hours'
        : metric === 'average_rating' ? 'out of 5'
        : metric === 'period_days' ? 'days'
        : ''
      const label = metric.replace(/_/g, ' ')
      summaryRows.push([section, label[0].toUpperCase() + label.slice(1), typeof value === 'number' && Number.isFinite(value) ? value : undefined, unit])
    }
  }

  const attendance = data.attendance_analytics
  const assessed = attendance.attended_shifts + attendance.no_shows
  addMetrics('Operational snapshot', data.overview)
  addMetrics('Performance metrics', { ...data.performance_metrics, guard_attendance_rate: assessed > 0 ? data.performance_metrics.guard_attendance_rate : undefined })
  addMetrics('Resource utilization', data.resource_utilization)
  addMetrics('Mission activity', data.mission_stats)
  addMetrics('Attendance summary', { ...attendance, attendance_rate: assessed > 0 ? attendance.attendance_rate : undefined })

  if (data.evaluation_analytics) {
    const { rating_distribution, ...summary } = data.evaluation_analytics
    addMetrics('Evaluation summary', { ...summary, average_rating: summary.total_evaluations > 0 ? summary.average_rating : undefined })
    for (const { rating, count } of rating_distribution) {
      if (Number.isFinite(rating) && Number.isFinite(count)) {
        summaryRows.push(['Rating distribution', `Rating ${rating} out of 5`, count, 'evaluations'])
      }
    }
  }

  const sheets: WorkbookSheet[] = [
    { name: 'Summary', title: 'SENTINEL | Operational analytics', context, columns: ['Section', 'Metric', 'Value', 'Unit'], rows: summaryRows },
    {
      name: 'Daily attendance',
      title: 'SENTINEL | Daily guard attendance',
      context: `${context} | Dates in Philippine time`,
      columns: [{ header: 'Date (PHT)', format: EXCEL_DATE }, 'Scheduled', 'Assessed', 'Attended', 'No-shows',
        { header: 'Attendance rate', format: EXCEL_PERCENT }, 'On time', 'Late', 'Completed', 'Partial', 'Authorized early release', 'Awaiting review'],
      rows: data.attendance_trend.map((day) => {
        const rate = calculateAttendanceRate(day.attended_shifts, day.no_shows)
        return [excelManilaDate(day.date), day.scheduled_shifts, day.attended_shifts + day.no_shows, day.attended_shifts, day.no_shows,
          rate === null ? null : rate / 100, day.on_time_check_ins, day.late_check_ins, day.completed_shifts,
          day.partial_shifts, day.authorized_early_releases, day.unresolved_shifts]
      }),
    },
  ]
  if (data.evaluation_trend) {
    sheets.push({
      name: 'Daily evaluations',
      title: 'SENTINEL | Daily guard evaluations',
      context: `${context} | Dates in Philippine time`,
      columns: [{ header: 'Date (PHT)', format: EXCEL_DATE }, { header: 'Average rating (out of 5)', format: EXCEL_DECIMAL }, 'Evaluations'],
      rows: data.evaluation_trend.map((day) => [
        excelManilaDate(day.date), day.evaluation_count > 0 ? day.average_rating : null, day.evaluation_count,
      ]),
    })
  }
  return sheets
}

export function performanceWorkbookSheet(guards: PerformanceExportRow[], context: string): WorkbookSheet {
  return {
    name: 'Guard performance',
    title: 'SENTINEL | Guard performance',
    context,
    frozenColumns: 1,
    columns: [
      'Guard', { header: 'Attendance rate', format: EXCEL_PERCENT }, 'Attended shifts', 'Total shifts', 'Late check-ins',
      'Completed shifts', 'No-shows', 'Incident reports filed', { header: 'Average evaluator rating', format: EXCEL_DECIMAL },
      'Evaluation count', { header: 'Period merit score', format: EXCEL_DECIMAL }, 'Shifts covered', 'Shifts replaced',
      'Partial shifts', 'Authorized early releases', 'Awaiting review',
    ],
    rows: guards.map((guard) => [
      guard.guardName, guard.attendedShifts + guard.noShows > 0 ? guard.attendanceRate / 100 : null,
      guard.attendedShifts, guard.totalShifts, guard.lateCheckIns, guard.completedShifts, guard.noShows, guard.incidentReportsSubmitted,
      guard.evaluationCount > 0 ? guard.averageClientRating : null, guard.evaluationCount, guard.meritScore,
      guard.replacementFrequency, guard.shiftsReplaced, guard.partialShifts, guard.authorizedEarlyReleases, guard.unresolvedShifts,
    ]),
  }
}
