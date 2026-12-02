import { ReactNode } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { fetchJsonOrThrow } from '../../../utils/api'
import MdrImportPage from '../MdrImportPage'

jest.mock('../../../config', () => ({ API_BASE_URL: 'http://localhost' }))
jest.mock('../../../utils/api', () => ({
  fetchJsonOrThrow: jest.fn(),
  getAuthHeaders: (headers?: Record<string, string>) => ({ Authorization: 'Bearer test-token', ...headers }),
}))
jest.mock('../../layout/OperationalShell', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}))
jest.mock('../MdrUploader', () => ({ __esModule: true, default: () => null }))

const request = jest.mocked(fetchJsonOrThrow)
const confirmation = 'DELETE MDR RESOURCES'
const deleteResult = { status: 'ok', deleted: { guards: 1, firearms: 2, vehicles: 3 } }

async function openClearDialog() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <MdrImportPage user={{ role: 'admin' }} activeView="mdr-import" onLogout={jest.fn()} onViewChange={jest.fn()} />
    </MemoryRouter>,
  )

  await user.click(screen.getByText('Danger zone'))
  const trigger = screen.getByRole('button', { name: 'Delete imported resource records' })
  await user.click(trigger)
  const dialog = within(screen.getByRole('dialog'))
  const input = dialog.getByRole('textbox', { name: /type delete mdr resources to confirm/i })
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  const confirm = dialog.getByRole('button', { name: 'Delete All' })
  return { user, trigger, dialog, input, cancel, confirm }
}

beforeEach(() => request.mockReset())

it('keeps Cancel available and sends no delete for blank, partial, or non-exact confirmation', async () => {
  const { user, trigger, input, cancel, confirm } = await openClearDialog()

  for (const phrase of ['', 'DELETE MDR', 'delete mdr resources', `${confirmation} `]) {
    await user.clear(input)
    if (phrase) await user.type(input, phrase)
    expect(confirm).toBeDisabled()
    expect(cancel).toBeEnabled()
    await user.click(confirm)
  }
  expect(request).not.toHaveBeenCalled()

  await user.click(cancel)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()

  await user.click(trigger)
  expect(screen.getByRole('textbox', { name: /type delete mdr resources to confirm/i })).toHaveValue('')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it('sends one request at a time and keeps a failed deletion visible and retryable', async () => {
  let failDelete!: (reason: Error) => void
  request.mockReturnValueOnce(new Promise((_resolve, reject) => { failDelete = reject }))
  request.mockResolvedValueOnce(deleteResult)
  const { user, trigger, dialog, input, cancel, confirm } = await openClearDialog()

  await user.type(input, confirmation)
  expect(confirm).toBeEnabled()
  await user.dblClick(confirm)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(
    'http://localhost/api/mdr/resources',
    {
      method: 'DELETE',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation }),
    },
    'Unable to clear current MDR resources.',
  )
  expect(cancel).toBeDisabled()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('dialog')).toBeInTheDocument()

  failDelete(new Error('Connection lost. Try again.'))
  expect(await dialog.findByRole('alert')).toHaveTextContent('Connection lost. Try again.')
  expect(input).toHaveValue(confirmation)
  expect(confirm).toBeEnabled()

  await user.click(confirm)
  expect(await screen.findByRole('status')).toHaveTextContent('1 guards, 2 firearms, and 3 vehicles deleted')
  expect(request).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})
