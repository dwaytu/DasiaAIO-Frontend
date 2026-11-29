import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider, ThemeToggleButton } from '../ThemeProvider'

it('follows system appearance until a user selects and persists a theme', async () => {
  const key = 'test-theme-preference'
  const media = Object.assign(new EventTarget(), { matches: true })
  const matchMedia = jest.spyOn(window, 'matchMedia').mockReturnValue(
    media as unknown as MediaQueryList,
  )
  const changeSystemAppearance = (matches: boolean) => {
    act(() => {
      media.matches = matches
      media.dispatchEvent(Object.assign(new Event('change'), { matches }))
    })
  }

  try {
    const { unmount } = render(<ThemeProvider storageKey={key}><ThemeToggleButton /></ThemeProvider>)
    expect(document.documentElement).toHaveClass('dark')

    changeSystemAppearance(false)
    expect(document.documentElement).toHaveClass('light')
    await userEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
    changeSystemAppearance(false)

    expect(document.documentElement).toHaveClass('dark')
    expect(localStorage.getItem(key)).toBe('dark')
    unmount()

    render(<ThemeProvider storageKey={key}><ThemeToggleButton /></ThemeProvider>)
    expect(document.documentElement).toHaveClass('dark')
  } finally {
    localStorage.removeItem(key)
    matchMedia.mockRestore()
  }
})
