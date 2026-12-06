import { act, renderHook, waitFor } from '@testing-library/react'
import { fetchNotificationPage } from '../notificationFeed'
import { useNotificationHistory } from '../useNotificationHistory'

jest.mock('../notificationFeed', () => ({ fetchNotificationPage: jest.fn() }))

const fetchPage = jest.mocked(fetchNotificationPage)
const notification = (id: string) => ({ id, created_at: '2026-01-01T00:00:00Z', is_read: false })

beforeEach(() => fetchPage.mockReset())

it('keeps the current page while retrying and deduplicates the older page', async () => {
  fetchPage
    .mockResolvedValueOnce({ notifications: [notification('new')], nextCursor: 'older' })
    .mockRejectedValueOnce(new Error('Temporary fixture failure'))
    .mockResolvedValueOnce({
      notifications: [notification('new'), notification('old')],
      nextCursor: null,
    })
  const { result } = renderHook(() => useNotificationHistory('guard'))
  await waitFor(() => expect(result.current.nextCursor).toBe('older'))

  act(() => result.current.loadMore())
  await waitFor(() => expect(result.current.error).toBe('Unable to load older notifications.'))
  expect(result.current.notifications.map((row) => row.id)).toEqual(['new'])

  act(() => result.current.loadMore())
  await waitFor(() => expect(result.current.notifications.map((row) => row.id)).toEqual(['new', 'old']))
  expect(result.current.nextCursor).toBeNull()
  expect(fetchPage.mock.calls.map(([user, cursor]) => [user, cursor])).toEqual([
    ['guard', null], ['guard', 'older'], ['guard', 'older'],
  ])
})

it('drops an outstanding response when the signed-in account changes', async () => {
  let resolveOld!: (value: Awaited<ReturnType<typeof fetchNotificationPage>>) => void
  fetchPage
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
    .mockResolvedValueOnce({ notifications: [notification('new-account')], nextCursor: null })
  const { result, rerender } = renderHook(({ user }) => useNotificationHistory(user), {
    initialProps: { user: 'first-guard' },
  })

  rerender({ user: 'second-guard' })
  await waitFor(() => expect(result.current.notifications[0]?.id).toBe('new-account'))
  await act(async () => resolveOld({ notifications: [notification('old-account')], nextCursor: null }))
  expect(fetchPage.mock.calls[0][2].aborted).toBe(true)
  expect(result.current.notifications.map((row) => row.id)).toEqual(['new-account'])
})
