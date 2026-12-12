import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import AttendanceReviewAction from '../dashboard/AttendanceReviewAction'
import TodaysShiftOperations from '../dashboard/TodaysShiftOperations'
import { fetchJsonOrThrow, HttpResponseError } from '../../utils/api'

jest.mock('../../config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../../utils/api', () => ({
  ...jest.requireActual('../../utils/api'),
  fetchJsonOrThrow: jest.fn(),
  getAuthHeaders: jest.fn(),
}))

const request = jest.mocked(fetchJsonOrThrow)
const evidence = {
  guardName: 'Island Guard', site: 'North Post', scheduledStart: '2026-11-28T23:00:00+08:00',
  scheduledEnd: '2026-11-29T07:00:00+08:00', recordedCheckIn: '2026-11-28T23:00:00+08:00',
  recordedCheckOut: '2026-11-29T03:05:00+08:00', checkInSource: 'geofence', status: 'early_checkout_review',
  allowedOutcomes: ['partial_shift_worked', 'authorized_early_release', 'completed'], handoff: null, review: null, version: 'version-1',
}

beforeEach(() => request.mockReset())

it('shows original evidence, converts Manila verified times, and reuses the request ID after a lost response', async () => {
  request.mockResolvedValueOnce(evidence).mockRejectedValueOnce(new Error('Connection lost. Try again.')).mockResolvedValueOnce(evidence)
  const onSaved = jest.fn()
  render(<AttendanceReviewAction shiftId="shift/one" guardName="Island Guard" onSaved={onSaved} />)
  const action = screen.getByRole('button', { name: 'Review attendance for Island Guard' })
  action.focus()
  fireEvent.click(action)
  const dialog = within(screen.getByRole('dialog', { name: 'Review attendance' }))
  expect(await dialog.findByText('North Post · Early checkout needs review')).toBeVisible()
  expect(dialog.getByText('geofence')).toBeVisible()
  expect(dialog.getByRole('region', { name: 'Recorded attendance' })).toBeVisible()
  expect(dialog.queryByRole('option', { name: 'Absent' })).toBeNull()
  fireEvent.change(dialog.getByLabelText('Outcome'), { target: { value: 'partial_shift_worked' } })
  fireEvent.change(dialog.getByLabelText('Review reason'), { target: { value: 'Confirmed the departure in the site log.' } })
  fireEvent.change(dialog.getByLabelText('Verified checkout'), { target: { value: '2026-11-29T03:04' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Save decision' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('Connection lost. Try again.')
  fireEvent.click(dialog.getByRole('button', { name: 'Save decision' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  const first = request.mock.calls[1]
  const retry = request.mock.calls[2]
  expect(first[0]).toBe('https://example.test/api/attendance/reviews/shift%2Fone')
  expect(JSON.parse(String(first[1]?.body))).toEqual({
    outcome: 'partial_shift_worked', expectedVersion: 'version-1', requestId: expect.any(String),
    reason: 'Confirmed the departure in the site log.', verifiedCheckOut: '2026-11-28T19:04:00.000Z',
  })
  expect(retry[1]?.body).toBe(first[1]?.body)
  expect(action).toHaveFocus()
})

it('preserves the review draft and blocks saving until failed evidence reload is recovered', async () => {
  request.mockResolvedValueOnce(evidence)
    .mockRejectedValueOnce(new HttpResponseError('Attendance evidence changed.', 409))
    .mockRejectedValueOnce(new Error('Could not load attendance evidence.'))
    .mockResolvedValueOnce({ ...evidence, version: 'version-2' })
    .mockResolvedValueOnce(evidence)
  const onSaved = jest.fn()
  render(<AttendanceReviewAction shiftId="shift-one" guardName="Island Guard" onSaved={onSaved} />)
  fireEvent.click(screen.getByRole('button', { name: 'Review attendance for Island Guard' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Review attendance' }))
  fireEvent.change(await dialog.findByLabelText('Outcome'), { target: { value: 'partial_shift_worked' } })
  const draftReason = 'Confirmed the departure in the site log.'
  fireEvent.change(dialog.getByLabelText('Review reason'), { target: { value: draftReason } })
  const save = dialog.getByRole('button', { name: 'Save decision' })
  fireEvent.click(save)
  expect(await dialog.findByRole('alert')).toHaveTextContent('Attendance evidence changed')
  expect(save).toBeDisabled()
  fireEvent.click(dialog.getByRole('button', { name: 'Reload evidence' }))
  expect(await dialog.findByRole('alert')).toHaveTextContent('Could not load attendance evidence.')
  expect(dialog.getByLabelText('Review reason')).toHaveValue(draftReason)
  expect(save).toBeDisabled()
  fireEvent.click(save)
  expect(request).toHaveBeenCalledTimes(3)

  fireEvent.click(dialog.getByRole('button', { name: 'Reload evidence' }))
  await waitFor(() => expect(save).toBeEnabled())
  fireEvent.click(save)
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  expect(JSON.parse(String(request.mock.calls[4][1]?.body))).toMatchObject({
    expectedVersion: 'version-2',
    reason: draftReason,
  })
})

it('shows action access and the shared status for reviewable shifts in Today’s Shifts', () => {
  const now = new Date()
  const recent = { id: 'shift', guard_id: 'guard', guard_name: 'Island Guard', start_time: now.toISOString() }
  render(<TodaysShiftOperations onAttendanceReviewed={jest.fn()} shifts={[
    { ...recent, status: 'attendance_unverified', reviewable: true },
    { ...recent, id: 'second', guard_name: 'Second Guard', status: 'awaiting_check_in' },
  ]} />)
  expect(screen.getByText('Attendance unverified')).toBeVisible()
  expect(screen.getByText('Awaiting check-in')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Review attendance for Island Guard' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Review attendance for Second Guard' })).toBeNull()
})
