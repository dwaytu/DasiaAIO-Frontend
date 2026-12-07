import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AnalyticsDashboard from '../AnalyticsDashboard'
import { fetchJsonOrThrow } from '../../utils/api'

jest.mock('../../config', () => ({
  API_BASE_URL: 'http://localhost:5000',
}))

jest.mock('../layout/OperationalShell', () => ({
  __esModule: true,
  default: ({ title, children }: { title: string; children: React.ReactNode }) => <main><h1>{title}</h1>{children}</main>,
}))

jest.mock('../../config/navigation', () => ({
  getSidebarNav: jest.fn(() => []),
}))

jest.mock('../../utils/api', () => ({
  fetchJsonOrThrow: jest.fn(async (url: string) => ({
    period: Object.fromEntries(new URL(url || 'http://localhost:5000').searchParams),
    overview: {
      total_guards: 2,
      active_guards: 1,
      total_missions: 2,
      completed_missions: 1,
      active_missions: 1,
      total_firearms: 2,
      allocated_firearms: 1,
      total_vehicles: 2,
      deployed_vehicles: 1,
    },
    performance_metrics: {
      mission_completion_rate: 50,
      average_mission_duration: 2,
      guard_attendance_rate: 57.1,
      firearm_availability_rate: 50,
      vehicle_utilization_rate: 50,
    },
    resource_utilization: {
      firearms_in_use: 1,
      firearms_available: 1,
      firearms_unavailable: 1,
      vehicles_deployed: 1,
      vehicles_available: 1,
      vehicles_unavailable: 1,
      guards_on_duty: 1,
      guards_available: 1,
      guards_unavailable: 0,
    },
    mission_stats: {
      total_missions_this_month: 2,
      completed_missions_this_month: 1,
      pending_missions: 1,
      average_guards_per_mission: 1,
      average_duration_hours: 2,
    },
    attendance_analytics: {
      period_days: 30,
      total_scheduled_shifts: 9,
      attended_shifts: 4,
      on_time_check_ins: 4,
      late_check_ins: 0,
      no_shows: 3,
      attendance_rate: 57.1,
    },
    attendance_trend: [
      { date: '2026-09-01', scheduled_shifts: 2, attended_shifts: 1, late_check_ins: 0, no_shows: 1 },
      { date: '2026-09-02', scheduled_shifts: 2, attended_shifts: 2, late_check_ins: 0, no_shows: 0 },
      { date: '2026-09-03', scheduled_shifts: 1, attended_shifts: 0, late_check_ins: 0, no_shows: 0 },
      { date: '2026-09-10', scheduled_shifts: 2, attended_shifts: 0, late_check_ins: 0, no_shows: 2 },
      { date: '2026-09-11', scheduled_shifts: 1, attended_shifts: 1, late_check_ins: 0, no_shows: 0 },
      { date: '2026-09-12', scheduled_shifts: 1, attended_shifts: 0, late_check_ins: 0, no_shows: 0, unresolved_shifts: 1 },
    ],
    evaluation_analytics: {
      period_days: 30,
      total_evaluations: 1,
      guards_evaluated: 1,
      average_rating: 4,
      low_rating_count: 0,
      rating_distribution: [1, 2, 3, 4, 5].map(rating => ({ rating, count: rating === 4 ? 1 : 0 })),
    },
    evaluation_trend: [
      { date: '2026-09-01', average_rating: 4.36, evaluation_count: 11 },
      { date: '2026-09-02', average_rating: 4.38, evaluation_count: 13 },
      { date: '2026-09-18', average_rating: 5, evaluation_count: 1 },
    ],
  })),
  getAuthHeaders: jest.fn(() => ({ Authorization: 'Bearer test-token' })),
}))

describe('AnalyticsDashboard', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('prints the rendered analytics report', async () => {
    const user = userEvent.setup()
    const printSpy = jest.spyOn(window, 'print').mockImplementation(() => undefined)

    render(
      <AnalyticsDashboard
        user={{ id: 'admin-1', email: 'admin@example.com', username: 'admin', role: 'admin' }}
        onLogout={jest.fn()}
        onViewChange={jest.fn()}
        activeView="analytics"
      />,
    )

    expect(await screen.findByText('Analytics Report')).toBeInTheDocument()
    expect(document.querySelector('.analytics-print-report')).toBeInTheDocument()
    expect(document.querySelector('.analytics-screen-hero')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Print analytics report' }))

    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1))
  })

  it('puts reporting context, operational summary, and controls before the charts', async () => {
    const user = userEvent.setup()
    render(
      <AnalyticsDashboard
        user={{ id: 'admin-1', email: 'admin@example.com', username: 'admin', role: 'admin' }}
        onLogout={jest.fn()}
        onViewChange={jest.fn()}
        activeView="analytics"
      />,
    )

    expect(await screen.findByRole('heading', { name: 'Operational snapshot' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText('Missions this month')).toBeInTheDocument()
    expect(screen.getByText('Active custody')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Reporting period' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print analytics report' })).toBeEnabled()
    expect(screen.getByText('Resource Availability')).toBeInTheDocument()
    expect(document.querySelector('.analytics-print-heading')).toHaveTextContent('SENTINEL Operational Analytics')

    const evaluationChart = screen.getByRole('img', { name: /Guard Evaluation Trend line chart, 3 recorded dates/ })
    const [first, second, third] = Array.from(evaluationChart.querySelectorAll('circle'), (point) => Number(point.getAttribute('cx')))
    expect(third - second).toBeCloseTo(16 * (second - first))
    const evaluationDisclosure = screen.getByText('for Guard Evaluation Trend').closest('summary')
    expect(evaluationDisclosure).not.toBeNull()
    await user.click(evaluationDisclosure!)
    const evaluationTable = screen.getByRole('table', { name: 'Guard Evaluation Trend data' })
    expect(within(evaluationTable).getByRole('rowheader', { name: '2026-09-01' })).toBeInTheDocument()
    expect(within(evaluationTable).getByRole('cell', { name: '4.36/5 · 11 evaluations' })).toBeInTheDocument()
    const attendanceChart = screen.getByRole('img', { name: /Guard Attendance Trend line chart, 4 recorded dates/ })
    expect(attendanceChart.querySelectorAll('path[fill="none"]')).toHaveLength(2)
    expect(attendanceChart.querySelectorAll('circle')).toHaveLength(4)
    const bridge = attendanceChart.querySelector('line[stroke-dasharray]')
    const assessedPoints = attendanceChart.querySelectorAll('circle')
    expect(bridge).toHaveAttribute('x1', assessedPoints[1].getAttribute('cx'))
    expect(bridge).toHaveAttribute('x2', assessedPoints[2].getAttribute('cx'))
    expect(attendanceChart.querySelectorAll('rect')).toHaveLength(2)
    expect(within(attendanceChart).getByText('100%')).toBeInTheDocument()
    await user.click(screen.getByText('for Guard Attendance Trend').closest('summary')!)
    const attendanceTable = screen.getByRole('table', { name: 'Guard Attendance Trend data' })
    expect(within(attendanceTable).getByRole('cell', { name: /50%.*1 of 2 assessed/ })).toBeInTheDocument()
    expect(within(attendanceTable).getAllByRole('cell', { name: /No assessed shifts.*1 scheduled/ })).toHaveLength(2)
    expect(within(attendanceTable).getByRole('cell', { name: /No assessed shifts.*1 awaiting review/ })).toBeInTheDocument()
    expect(within(attendanceTable).getByRole('cell', { name: /^0%.*0 of 2 assessed/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Shift count' }))
    expect(within(attendanceTable).getByRole('cell', { name: /0 attended.*2 scheduled/ })).toBeInTheDocument()
  })

  it('gives a live-service recovery hint instead of a local development port', async () => {
    jest.mocked(fetchJsonOrThrow).mockRejectedValueOnce(new Error('Service unavailable'))

    render(
      <AnalyticsDashboard
        user={{ id: 'admin-1', email: 'admin@example.com', username: 'admin', role: 'admin' }}
        onLogout={jest.fn()}
        onViewChange={jest.fn()}
        activeView="analytics"
      />,
    )

    expect(await screen.findByText('Failed to load analytics data')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Analytics could not be refreshed.')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(screen.getByRole('heading', { name: 'Analytics' })).toBeInTheDocument()
    expect(screen.getByLabelText('From')).toBeEnabled()
    expect(screen.getByLabelText('To')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Print analytics report' })).toBeDisabled()
    expect(screen.queryByText(/running on port 5000/i)).not.toBeInTheDocument()
  })

  it('distinguishes missing analytics from recorded zero counts', async () => {
    const baseline = await jest.mocked(fetchJsonOrThrow)('', {}, '')
    const data = baseline as {
      overview: Record<string, number>
      resource_utilization: Record<string, number>
      attendance_analytics: Record<string, number>
    }
    jest.mocked(fetchJsonOrThrow).mockImplementationOnce(async url => ({
      ...data,
      period: Object.fromEntries(new URL(String(url)).searchParams),
      overview: { ...data.overview, total_missions: 0, total_vehicles: 0, deployed_vehicles: 0 },
      resource_utilization: { ...data.resource_utilization, vehicles_deployed: 0, vehicles_available: 0, vehicles_unavailable: 0 },
      attendance_analytics: { ...data.attendance_analytics, unresolved_shifts: 0 },
      evaluation_analytics: undefined,
      evaluation_trend: undefined,
    }))

    render(
      <AnalyticsDashboard
        user={{ id: 'admin-1', email: 'admin@example.com', username: 'admin', role: 'admin' }}
        onLogout={jest.fn()}
        onViewChange={jest.fn()}
        activeView="analytics"
      />,
    )

    expect(await screen.findByText('Evaluation summary and distribution unavailable.')).toBeInTheDocument()
    expect(screen.getByText('Evaluation trend unavailable.')).toBeInTheDocument()
    expect(screen.getByText('Overall mission completion unavailable')).toBeInTheDocument()
    expect(screen.getByText('0 active / 0 total')).toBeInTheDocument()
    expect(screen.getByText('Utilization rate unavailable')).toBeInTheDocument()
    const disclosure = screen.getByText('for Guard Attendance Breakdown').closest('summary')!
    const attendanceOutcomes = within(disclosure.closest('details')!).getByText('Awaiting review').closest('dl')
    expect(attendanceOutcomes).not.toBeNull()
    expect(attendanceOutcomes).not.toBeVisible()
    const user = userEvent.setup()
    await user.click(disclosure)
    expect(attendanceOutcomes).toBeVisible()
    expect(within(attendanceOutcomes!).getByText('0')).toBeInTheDocument()
    expect(within(attendanceOutcomes!).getAllByText('Unavailable')).toHaveLength(3)
    await user.click(disclosure)
    expect(attendanceOutcomes).not.toBeVisible()
    expect(screen.queryByRole('img', { name: /Guard Evaluation Distribution/ })).not.toBeInTheDocument()
  })
})
