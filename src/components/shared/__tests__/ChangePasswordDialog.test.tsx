import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ChangePasswordDialog from '../ChangePasswordDialog'
import RequiredPasswordChangeModal from '../../auth/RequiredPasswordChangeModal'
import { clearAuthSession, getAuthToken, getRefreshToken, storeAuthSession } from '../../../utils/api'

jest.mock('../../../config', () => ({ API_BASE_URL: 'http://localhost:5000' }))

describe('ChangePasswordDialog', () => {
  beforeEach(() => {
    storeAuthSession('test-token', 'test-refresh')
    global.fetch = jest.fn()
  })

  afterEach(() => {
    clearAuthSession()
    jest.restoreAllMocks()
  })

  it('validates required values before sending a request', async () => {
    const user = userEvent.setup()
    render(<ChangePasswordDialog userId="user-1" open onClose={jest.fn()} onSuccess={jest.fn()} />)

    await user.click(screen.getByRole('button', { name: 'Change Password' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Enter your current password.')
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['a replacement pair', { token: 'new-access', refreshToken: 'new-refresh' }, 'new-access', 'new-refresh'],
    ['a message-only response', {}, 'test-token', 'test-refresh'],
    ['an incomplete pair', { token: 'new-access' }, 'test-token', 'test-refresh'],
  ])('submits once and closes with %s', async (_, tokens, expectedAccess, expectedRefresh) => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onSuccess = jest.fn(() => [getAuthToken(), getRefreshToken()])
    ;(global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({ message: 'Password changed successfully', ...tokens }), { status: 200 }))
    render(<ChangePasswordDialog userId="user-1" open onClose={onClose} onSuccess={onSuccess} />)

    await user.type(screen.getByLabelText('Current password'), 'OldPassword!123')
    await user.type(screen.getByLabelText('New password'), 'NewPassword!123')
    await user.type(screen.getByLabelText('Confirm new password'), 'NewPassword!123')
    await user.click(screen.getByRole('button', { name: 'Change Password' }))

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/users/user-1/password/change'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ currentPassword: 'OldPassword!123', newPassword: 'NewPassword!123' }) }))
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveReturnedWith([expectedAccess, expectedRefresh])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('installs the replacement session before clearing the temporary-password requirement', async () => {
    const user = userEvent.setup()
    const onComplete = jest.fn(() => [getAuthToken(), getRefreshToken()])
    ;(global.fetch as jest.Mock).mockResolvedValue(new Response(JSON.stringify({
      message: 'Password changed successfully',
      token: 'new-access',
      refreshToken: 'new-refresh',
    }), { status: 200 }))
    render(<RequiredPasswordChangeModal userId="user-1" onComplete={onComplete} onLogout={jest.fn()} />)

    await user.type(screen.getByLabelText('Temporary password'), 'OldPassword!123')
    await user.type(screen.getByLabelText('New password'), 'NewPassword!123')
    await user.type(screen.getByLabelText('Confirm new password'), 'NewPassword!123')
    await user.click(screen.getByRole('button', { name: 'Save new password' }))

    await waitFor(() => expect(onComplete).toHaveReturnedWith(['new-access', 'new-refresh']))
  })
})
