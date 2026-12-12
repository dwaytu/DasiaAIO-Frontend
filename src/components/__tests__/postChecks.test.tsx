import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import GuardPostChecks from '../guards/GuardPostChecks'
import PostCheckOperations from '../dashboard/PostCheckOperations'
import { fetchJsonOrThrow, HttpResponseError } from '../../utils/api'
import type { PostCheck } from '../../utils/postChecks'

jest.mock('../../config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../../utils/api', () => ({
  HttpResponseError: jest.requireActual('../../utils/api').HttpResponseError,
  fetchJsonOrThrow: jest.fn(),
  getAuthHeaders: (headers: Record<string, string>) => ({ ...headers, Authorization: 'Bearer test-token' }),
}))

const fetchPostChecks = jest.mocked(fetchJsonOrThrow)
const CHECK: PostCheck = {
  id: 'check-1',
  shiftId: 'shift-1',
  guardId: 'guard-1',
  guardName: 'Guard One',
  siteId: 'site-1',
  siteName: 'North gate',
  sentAt: '2026-11-28T00:15:00Z',
  dueAt: '2026-11-28T00:20:00Z',
  respondedAt: null,
  missedAt: null,
  cancelledAt: null,
  resolvedAt: null,
  resolvedBy: null,
  method: null,
  outcome: null,
  notes: null,
}

const LATE_RESPONSE = { ...CHECK, respondedAt: '2026-11-28T00:21:00Z', missedAt: CHECK.dueAt }
const SHIFT = {
  id: 'shift-1',
  guardId: 'guard-1',
  guardName: 'Guard One',
  siteId: 'site-1',
  siteName: 'North gate',
  startAt: '2026-11-28T00:00:00Z',
  endAt: '2026-11-28T08:00:00Z',
  phoneLastSeenAt: '2026-11-28T00:18:00Z',
  guardLastVerifiedAt: null,
}

const SITE = { id: 'site-1', name: 'North gate', enabled: true, responseMinutes: 5, supervisorId: 'supervisor-1' }
const MANAGEMENT_DATA = { checks: [], sites: [SITE], supervisors: [{ id: 'supervisor-1', name: 'Supervisor One' }], shifts: [SHIFT], canConfigure: false, exceptions: [] }

beforeEach(() => {
  fetchPostChecks.mockReset()
})

afterEach(() => {
  jest.restoreAllMocks()
})

it('keeps an offline prompt and records a late receipt only after reconnection and an explicit response', async () => {
  let checks = [CHECK]
  fetchPostChecks.mockImplementation(async (input) => {
    if (String(input).endsWith('/respond')) {
      checks = [LATE_RESPONSE]
      return LATE_RESPONSE
    }
    return { checks }
  })

  const { rerender } = render(<GuardPostChecks online showWhenIdle />)
  const action = await screen.findByRole('button', { name: 'Respond to post check' })
  rerender(<GuardPostChecks online={false} showWhenIdle />)
  expect(action).toBeDisabled()
  expect(screen.getByText(/Offline. Post check responses/)).toBeVisible()
  expect(screen.getByText(CHECK.siteName)).toBeVisible()
  expect(fetchPostChecks).toHaveBeenCalledTimes(1)

  rerender(<GuardPostChecks online showWhenIdle />)
  expect(action).toBeEnabled()
  fireEvent.click(action)
  expect(await screen.findByText(/Late response received/)).toBeVisible()
  expect(fetchPostChecks).toHaveBeenCalledWith('https://example.test/api/post-checks/check-1/respond', expect.objectContaining({ method: 'POST' }), expect.any(String))
  expect(screen.queryByRole('button', { name: 'Respond to post check' })).not.toBeInTheDocument()
})

it('confirms a guard reply from the matching saved check when the response is lost', async () => {
  const otherReceipt = { ...LATE_RESPONSE, id: 'unrelated-check' }
  let checks = [CHECK, otherReceipt]
  fetchPostChecks.mockImplementation(async (input) => {
    if (String(input).endsWith('/respond')) throw new Error('Connection dropped.')
    return { checks }
  })

  render(<GuardPostChecks online showWhenIdle={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Respond to post check' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection dropped.')

  checks = [LATE_RESPONSE, otherReceipt]
  fireEvent.focus(window)
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  expect(screen.getByText(/Late response received/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Respond to post check' })).not.toBeInTheDocument()
  expect(fetchPostChecks.mock.calls.filter(([url]) => String(url).endsWith('/respond'))).toHaveLength(1)
})

it('keeps late responses in the follow-up queue and sends supervisor resolution without pilot settings access', async () => {
  let checks: PostCheck[] = [LATE_RESPONSE, { ...CHECK, id: 'cancelled', guardName: 'Cancelled guard', missedAt: CHECK.dueAt, cancelledAt: CHECK.dueAt }]
  fetchPostChecks.mockImplementation(async (input) => {
    if (String(input).endsWith('/resolve')) {
      const resolved = {
        ...LATE_RESPONSE,
        resolvedAt: '2026-11-28T00:23:00Z',
        resolvedByName: 'Supervisor One',
        method: 'phone',
        outcome: 'confirmed_present',
        notes: 'Presence checked with the site desk.',
      }
      checks = [resolved]
      return resolved
    }
    return { ...MANAGEMENT_DATA, checks }
  })

  render(<PostCheckOperations />)
  const action = await screen.findByRole('button', { name: 'Record follow-up for Guard One' })
  expect(screen.getByText('Follow-up queue (1)')).toBeVisible()
  expect(screen.getByText('Late response received')).toBeVisible()
  expect(screen.getByText('Presence unverified')).toBeVisible()
  expect(screen.getByText('Prompt sent')).toBeVisible()
  expect(screen.getByText(/^Shift .* to /)).toBeVisible()
  expect(screen.queryByText('Cancelled guard')).not.toBeInTheDocument()
  expect(screen.queryByText('Pilot site settings')).not.toBeInTheDocument()

  fireEvent.click(action)
  const dialog = screen.getByRole('dialog', { name: 'Record follow-up' })
  fireEvent.change(within(dialog).getByLabelText('Contact method'), { target: { value: 'phone' } })
  fireEvent.change(within(dialog).getByLabelText('Outcome'), { target: { value: 'confirmed_present' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save follow-up' }))
  await waitFor(() => expect(screen.getByText('Follow-up queue (0)')).toBeVisible())
  expect(fetchPostChecks).toHaveBeenCalledWith('https://example.test/api/post-checks/check-1/resolve', expect.objectContaining({
    method: 'PUT',
    body: JSON.stringify({ method: 'phone', outcome: 'confirmed_present' }),
  }), expect.any(String))
  fireEvent.click(screen.getByText('Recent follow-up history (1)'))
  expect(screen.getByText(/Supervisor One/)).toBeVisible()
  expect(screen.getByText('Confirmed present')).toBeVisible()
  expect(screen.getByText('Presence checked with the site desk.')).toBeVisible()
  expect(screen.getByText('Late response received')).toBeVisible()
})

it('uses stored shift timing and omits current verification details for a reassigned shift', async () => {
  fetchPostChecks.mockResolvedValue({
    ...MANAGEMENT_DATA,
    shifts: [{ ...SHIFT, guardId: 'guard-2', guardName: 'Guard Two' }],
    checks: [{ ...LATE_RESPONSE, shiftStartAt: '2026-11-27T00:00:00Z', shiftEndAt: '2026-11-27T08:00:00Z' }],
  })

  render(<PostCheckOperations />)
  const queue = (await screen.findByText('Presence unverified')).closest('li')!
  expect(within(queue).getByText(/^Shift .*Nov 27, 2026/)).toBeVisible()
  expect(within(queue).getAllByText('—')).toHaveLength(2)
})

it('saves admin pilot settings and sends Philippine exception times as UTC', async () => {
  fetchPostChecks.mockImplementation(async (input) => {
    if (String(input).endsWith('/manage')) return { ...MANAGEMENT_DATA, canConfigure: true }
    return {}
  })

  render(<PostCheckOperations />)
  fireEvent.click(await screen.findByText('Pilot site settings'))
  fireEvent.change(screen.getByLabelText('Pilot site'), { target: { value: 'site-1' } })
  fireEvent.change(screen.getByLabelText('Response window (minutes)'), { target: { value: '8' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save pilot settings' }))
  expect(await screen.findByText('Pilot site settings saved.')).toBeVisible()
  expect(fetchPostChecks).toHaveBeenCalledWith('https://example.test/api/post-checks/sites/site-1', expect.objectContaining({
    method: 'PUT',
    body: JSON.stringify({ enabled: true, responseMinutes: 8, supervisorId: 'supervisor-1' }),
  }), expect.any(String))

  fireEvent.click(screen.getByText('Pilot shifts and exceptions'))
  fireEvent.change(screen.getByLabelText('Shift'), { target: { value: 'shift-1' } })
  fireEvent.change(screen.getByLabelText('Starts (Philippine time)'), { target: { value: '2026-11-28T09:00' } })
  fireEvent.change(screen.getByLabelText('Ends (Philippine time)'), { target: { value: '2026-11-28T09:15' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save shift exception' }))
  expect(await screen.findByText('Shift exception saved.')).toBeVisible()
  expect(fetchPostChecks).toHaveBeenCalledWith('https://example.test/api/post-checks/exceptions', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ shiftId: 'shift-1', kind: 'break', startsAt: '2026-11-28T01:00:00.000Z', endsAt: '2026-11-28T01:15:00.000Z' }),
  }), expect.any(String))
})

it('sends active pilot checks only, reuses the uncertain request ID, and displays the pending deadline', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-28T00:15:00Z'))
  const upcoming = { ...SHIFT, id: 'shift-2', guardId: 'guard-2', guardName: 'Guard Two', startAt: '2026-11-28T01:00:00Z' }
  let checks: PostCheck[] = []
  let attempts = 0
  fetchPostChecks.mockImplementation(async (input, init) => {
    if (String(input).endsWith('/trigger')) {
      attempts += 1
      if (attempts === 1) throw new Error('Connection dropped. Send status is unknown.')
      const body = JSON.parse(String(init?.body)) as { requestId: string }
      const pending = { ...CHECK, id: body.requestId }
      checks = [pending]
      return pending
    }
    return { ...MANAGEMENT_DATA, shifts: [SHIFT, upcoming], checks, canConfigure: true }
  })

  render(<PostCheckOperations />)
  fireEvent.click(await screen.findByText('Pilot shifts and exceptions'))
  const send = screen.getByRole('button', { name: 'Send post check now for Guard One' })
  expect(screen.queryByRole('button', { name: 'Send post check now for Guard Two' })).not.toBeInTheDocument()

  fireEvent.click(send)
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection dropped. Send status is unknown.')
  fireEvent.click(send)
  expect(await screen.findByText(/Post check pending\. Response due/)).toBeVisible()
  expect(screen.getByText('Post check sent to Guard One.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Send post check now for Guard One' })).not.toBeInTheDocument()

  const requests = fetchPostChecks.mock.calls.filter(([input]) => String(input).endsWith('/trigger'))
  expect(requests).toHaveLength(2)
  expect(requests[0][1]?.method).toBe('POST')
  const payload = JSON.parse(String(requests[0][1]?.body))
  expect(payload).toEqual({ shiftId: 'shift-1', guardId: 'guard-1', siteId: 'site-1', requestId: expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) })
  expect(JSON.parse(String(requests[1][1]?.body))).toEqual(payload)
})

it('shows pending checks to supervisors without exposing the manual send action', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-28T00:15:00Z'))
  const otherActiveShift = { ...SHIFT, id: 'shift-2', guardId: 'guard-2', guardName: 'Guard Two' }
  fetchPostChecks.mockResolvedValue({ ...MANAGEMENT_DATA, checks: [CHECK], shifts: [SHIFT, otherActiveShift] })

  render(<PostCheckOperations />)
  fireEvent.click(await screen.findByText('Pilot shifts and exceptions'))
  expect(screen.getByText(/Post check pending\. Response due/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /Send post check now/ })).not.toBeInTheDocument()
})

it('confirms the saved manual post check after a dropped reply and stays confirmed after the guard responds', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-28T00:15:00Z'))
  let checks: PostCheck[] = []
  fetchPostChecks.mockImplementation(async (input, init) => {
    if (String(input).endsWith('/trigger')) {
      const { requestId } = JSON.parse(String(init?.body)) as { requestId: string }
      checks = [{ ...CHECK, id: requestId }]
      throw new Error('Connection dropped.')
    }
    return { ...MANAGEMENT_DATA, checks, canConfigure: true }
  })

  render(<PostCheckOperations />)
  fireEvent.click(await screen.findByText('Pilot shifts and exceptions'))
  fireEvent.click(screen.getByRole('button', { name: 'Send post check now for Guard One' }))
  expect(await screen.findByText('Post check sent to Guard One.')).toBeVisible()
  expect(screen.getByText(/Post check pending\. Response due/)).toBeVisible()
  checks = checks.map((check) => ({ ...check, respondedAt: '2026-11-28T00:16:00Z' }))
  fireEvent(document, new Event('visibilitychange'))
  expect(await screen.findByRole('button', { name: 'Send post check now for Guard One' })).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByText('Post check sent to Guard One.')).toBeVisible()
  expect(fetchPostChecks.mock.calls.filter(([url]) => String(url).endsWith('/trigger'))).toHaveLength(1)
})

it('keeps a stale follow-up draft, blocks another save and refreshes the queue', async () => {
  let checks: PostCheck[] = [LATE_RESPONSE]
  fetchPostChecks.mockImplementation(async (input) => {
    if (String(input).endsWith('/resolve')) {
      checks = [{ ...LATE_RESPONSE, resolvedAt: '2026-11-28T00:23:00Z' }]
      throw new HttpResponseError('This follow-up was already recorded.', 409)
    }
    return { ...MANAGEMENT_DATA, checks }
  })
  render(<PostCheckOperations />)
  fireEvent.click(await screen.findByRole('button', { name: 'Record follow-up for Guard One' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Record follow-up' }))
  fireEvent.change(dialog.getByLabelText('Contact method'), { target: { value: 'phone' } })
  fireEvent.change(dialog.getByLabelText('Outcome'), { target: { value: 'confirmed_present' } })
  fireEvent.change(dialog.getByLabelText('Notes (optional)'), { target: { value: 'Keep this draft.' } })
  const save = dialog.getByRole('button', { name: 'Save follow-up' })
  fireEvent.click(save)
  expect(await dialog.findByRole('alert')).toHaveTextContent('already recorded')
  expect(save).toBeDisabled()
  expect(dialog.getByLabelText('Notes (optional)')).toHaveValue('Keep this draft.')
  fireEvent.click(dialog.getByRole('button', { name: 'Close dialog' }))
  expect(await screen.findByText('Follow-up queue (0)')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(fetchPostChecks.mock.calls.filter(([url]) => String(url).endsWith('/resolve'))).toHaveLength(1)
})
