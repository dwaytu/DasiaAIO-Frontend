import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CreateGuardAccountModal from '../CreateGuardAccountModal'
import { fetchJsonOrThrow } from '../../../utils/api'

jest.mock('../../../config', () => ({ API_BASE_URL: 'http://localhost:5000' }))
jest.mock('../../../utils/api', () => ({
  fetchJsonOrThrow: jest.fn(),
  getAuthHeaders: jest.fn(() => ({ Authorization: 'Bearer test-token' })),
}))

const fetchMock = fetchJsonOrThrow as jest.MockedFunction<typeof fetchJsonOrThrow>

describe('CreateGuardAccountModal', () => {
  beforeEach(() => {
    fetchMock.mockResolvedValue({ guardCode: 'G-0181', requiresApproval: false })
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it('shows the server-assigned Guard ID after creating a guard account', async () => {
    const user = userEvent.setup()
    const onCreated = jest.fn()

    render(
      <CreateGuardAccountModal
        isOpen
        onClose={jest.fn()}
        viewerRole="admin"
        onCreated={onCreated}
      />,
    )

    await user.type(screen.getByLabelText('First Name'), 'Juan')
    await user.type(screen.getByLabelText('Middle Initial (optional)'), 'p.')
    await user.type(screen.getByLabelText('Last Name'), 'Dela Cruz')
    expect(screen.getByText('Roster display: Dela Cruz, Juan P.')).toBeInTheDocument()
    const username = screen.getByLabelText('Username')
    const email = screen.getByLabelText('Email')
    await user.clear(username)
    await user.type(username, 'juan_guard')
    await user.clear(email)
    await user.type(email, 'juan@example.test')
    const password = screen.getByLabelText('Password')
    await user.type(screen.getByLabelText('Phone Number'), '09171234567')
    await user.type(screen.getByLabelText('License Number'), 'LIC-001')
    fireEvent.change(screen.getByLabelText('License Expiry Date'), { target: { value: '2027-01-01' } })

    const submit = screen.getByRole('button', { name: 'Create Guard Account' })
    await user.type(password, 'ShortPass1!')
    await user.click(submit)
    expect(password).toHaveAccessibleDescription('Use at least 12 characters.')
    expect(fetchMock).not.toHaveBeenCalled()

    await user.clear(password)
    await user.type(password, 'LongPassword123')
    await user.click(submit)
    expect(password).toHaveAccessibleDescription('Include uppercase and lowercase letters, a number, and a symbol.')
    expect(fetchMock).not.toHaveBeenCalled()

    await user.clear(password)
    await user.type(password, 'SecurePass123!')
    await user.click(submit)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      fullName: 'Dela Cruz, Juan P.',
    })
    expect(screen.getByText('Guard account created successfully.')).toBeInTheDocument()
    expect(screen.getByText('Guard ID: G-0181')).toBeInTheDocument()
    expect(onCreated).toHaveBeenCalledWith({
      guardCode: 'G-0181',
      fullName: 'Dela Cruz, Juan P.',
      requiresApproval: false,
    })
  })
})
