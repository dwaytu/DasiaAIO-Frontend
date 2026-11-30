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

export interface PerformanceCsvRow {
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

function escapeCsv(value: string | number): string {
  const normalized = String(value).replace(/"/g, '""')
  return `"${normalized}"`
}

export function calculateAttendanceRate(attended: number, noShows: number): number | null {
  const assessed = attended + noShows
  return assessed > 0 ? Math.round(attended * 1000 / assessed) / 10 : null
}

export function buildAnalyticsCsv(data: AnalyticsData, periodDays: number, loadedAt: number, stale: boolean): string {
  const rows: (string | number)[][] = [
    ['Section', 'Date (Manila)', 'Metric', 'Value', 'Unit'],
    ['Report', '', 'Period', periodDays, 'days'],
    ['Report', '', 'Data loaded at (UTC)', new Date(loadedAt).toISOString(), ''],
    ['Report', '', 'Latest refresh', stale ? 'Failed; last loaded data retained' : 'Successful', ''],
  ]

  const addMetrics = (section: string, metrics: Record<string, number | undefined>, date = '') => {
    for (const [metric, value] of Object.entries(metrics)) {
      if (!/^[a-z][a-z_]*$/.test(metric)) continue
      const unit = metric.endsWith('_rate') ? '%'
        : metric.endsWith('_hours') || metric === 'average_mission_duration' ? 'hours'
        : metric === 'average_rating' ? 'out of 5'
        : metric === 'period_days' ? 'days'
        : ''
      const label = metric.replace(/_/g, ' ')
      rows.push([section, date, label[0].toUpperCase() + label.slice(1), typeof value === 'number' && Number.isFinite(value) ? value : '', unit])
    }
  }

  const attendance = data.attendance_analytics
  const hasAssessments = attendance.attended_shifts + attendance.no_shows > 0
  addMetrics('Operational snapshot', data.overview)
  addMetrics('Performance metrics', {
    ...data.performance_metrics,
    guard_attendance_rate: hasAssessments ? data.performance_metrics.guard_attendance_rate : undefined,
  })
  addMetrics('Resource utilization', data.resource_utilization)
  addMetrics('Mission activity', data.mission_stats)
  addMetrics('Attendance summary', {
    ...attendance,
    attendance_rate: hasAssessments ? attendance.attendance_rate : undefined,
  })
  for (const { date, ...counts } of data.attendance_trend) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    addMetrics('Daily attendance', {
      ...counts,
      assessed_shifts: counts.attended_shifts + counts.no_shows,
      attendance_rate: calculateAttendanceRate(counts.attended_shifts, counts.no_shows) ?? undefined,
    }, date)
  }

  if (data.evaluation_analytics) {
    const { rating_distribution, ...summary } = data.evaluation_analytics
    addMetrics('Evaluation summary', {
      ...summary,
      average_rating: summary.total_evaluations > 0 ? summary.average_rating : undefined,
    })
    for (const { rating, count } of rating_distribution) {
      if (Number.isFinite(rating) && Number.isFinite(count)) {
        rows.push(['Rating distribution', '', `Rating ${rating} out of 5`, count, 'evaluations'])
      }
    }
  }
  for (const { date, ...metrics } of data.evaluation_trend ?? []) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      addMetrics('Daily evaluations', {
        ...metrics,
        average_rating: metrics.evaluation_count > 0 ? metrics.average_rating : undefined,
      }, date)
    }
  }

  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n')
}

export function buildPerformanceCsv(guards: PerformanceCsvRow[]): string {
  const rows = [
    ['Guard', 'Attendance Rate', 'Attended Shifts', 'Total Shifts', 'Late Check-ins', 'Completed Shifts', 'No-shows', 'Incident Reports Filed', 'Average Evaluator Rating', 'Evaluation Count', 'Period Merit Score', 'Shifts Covered', 'Shifts Replaced', 'Partial Shifts', 'Authorized Early Releases', 'Awaiting Review'],
    ...guards.map((guard) => [
      guard.guardName,
      guard.attendanceRate,
      guard.attendedShifts,
      guard.totalShifts,
      guard.lateCheckIns,
      guard.completedShifts,
      guard.noShows,
      guard.incidentReportsSubmitted,
      guard.evaluationCount > 0 ? guard.averageClientRating : '',
      guard.evaluationCount,
      guard.meritScore,
      guard.replacementFrequency,
      guard.shiftsReplaced ?? '',
      guard.partialShifts ?? '',
      guard.authorizedEarlyReleases ?? '',
      guard.unresolvedShifts ?? '',
    ]),
  ]

  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n')
}
