import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import GuardShiftRelief from '../guards/GuardShiftRelief'
import ShiftReliefQueue from '../dashboard/ShiftReliefQueue'
import { requestShiftRelief, type ReliefRequest } from '../../utils/shiftRelief'

jest.mock('../../config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../../utils/shiftRelief', () => ({
  ...jest.requireActual('../../utils/shiftRelief'),
  requestShiftRelief: jest.fn(),
}))

const request = jest.mocked(requestShiftRelief)
const emergency: ReliefRequest = {
  id: 'request', shiftId: 'shift', guardId: 'guard', guardName: 'Original Guard',
  siteName: 'Gate One', shiftEndAt: '2026-11-28T15:00:00Z', reason: 'Urgent departure',
  status: 'pending', requestedAt: '2026-11-28T10:00:05Z',
  reportedDepartureAt: '2026-11-28T10:00:00Z', receivedDepartureAt: '2026-11-28T10:00:05Z',
  relieverId: null, relieverName: null, reliefShiftId: null, handedOffAt: null, coverageNeeded: true,
}

beforeEach(() => {
  localStorage.clear()
  request.mockReset()
})

it('keeps an emergency report queued under the guard and sends its original time when reconnected', async () => {
  request.mockImplementation(async (path) => path === '/requests' ? emergency : { requests: [] })
  const props = {
    guardId: 'guard', shift: { id: 'shift', client_site: 'Gate One' },
    onClose: jest.fn(), onAttendanceChanged: jest.fn(),
  }
  const { rerender } = render(<GuardShiftRelief {...props} initialImmediate online={false} />)
  expect(screen.getByLabelText('I need to leave now')).toBeChecked()
  fireEvent.change(screen.getByLabelText('Short reason'), { target: { value: 'Urgent departure' } })
  fireEvent.click(screen.getByRole('button', { name: 'Report emergency departure' }))
  expect(screen.getByText(/Waiting to send.*Saved on this device/)).toBeVisible()
  expect(screen.queryByText(/Sent to leadership/)).not.toBeInTheDocument()
  const payload = JSON.parse(localStorage.getItem('sentinel.relief.pending.guard')!)
  expect(payload).toEqual(expect.objectContaining({
    shiftId: 'shift', immediateDeparture: true, reportedDepartureAt: expect.any(String), requestId: expect.any(String),
  }))
  expect(request).not.toHaveBeenCalled()

  rerender(<GuardShiftRelief {...props} online shift={null} />)
  expect(await screen.findByText(/Coverage needed.*Gate One/)).toBeVisible()
  expect(screen.getByText(/Sent to leadership/)).toBeVisible()
  expect(request).toHaveBeenCalledWith('/requests', expect.objectContaining({ body: JSON.stringify(payload) }))
  expect(localStorage.getItem('sentinel.relief.pending.guard')).toBeNull()
  await waitFor(() => expect(props.onAttendanceChanged).toHaveBeenCalledTimes(1))
})

it('keeps emergency coverage open after staff assigns a reliever', async () => {
  let queued = emergency
  request.mockImplementation(async (path) => {
    if (path.endsWith('/candidates')) return { guards: [{ id: 'reliever', name: 'Available Guard' }] }
    if (path.endsWith('/assign')) {
      queued = { ...emergency, status: 'assigned', relieverName: 'Available Guard' }
      return queued
    }
    return { requests: [queued] }
  })
  const onAssigned = jest.fn()
  render(<ShiftReliefQueue onAssigned={onAssigned} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Assign reliever for Original Guard' }))
  const dialog = screen.getByRole('dialog', { name: 'Assign reliever' })
  fireEvent.change(await within(dialog).findByLabelText('Reliever'), { target: { value: 'reliever' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm assignment' }))
  expect(await screen.findByText(/Available Guard.*Awaiting check-in/)).toBeVisible()
  expect(screen.getByText('Coverage needed')).toBeVisible()
  expect(onAssigned).toHaveBeenCalledTimes(1)
})
