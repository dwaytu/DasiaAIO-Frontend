import { fireEvent, render, screen } from '@testing-library/react'
import Sidebar, { SidebarItem } from '../Sidebar'

jest.mock('../../hooks/useServiceHealth', () => ({
  useServiceHealth: () => ({
    services: {
      database: 'online',
      apiGateway: 'online',
      monitoringNodes: 'online',
      vehicleTelemetry: 'online',
      authenticationService: 'online',
      lastChecked: '12:00 PM',
    },
  }),
}))

jest.mock('../SidebarBrand', () => () => <div>SENTINEL</div>)

const items: SidebarItem[] = [
  { view: 'dashboard', label: 'Dashboard', group: 'Operations' },
  { view: 'approvals', label: 'Approvals', group: 'People & approvals' },
  { view: 'requests', label: 'Requests', group: 'Operations' },
  { view: 'schedule', label: 'Schedule', group: 'Operations' },
  { view: 'calendar', label: 'Calendar', group: 'Operations' },
  { view: 'analytics', label: 'Analytics', group: 'Reports' },
  { view: 'merit', label: 'Merit', group: 'Reports' },
  { view: 'allocation', label: 'Allocation', group: 'Fleet & equipment' },
  { view: 'firearms', label: 'Firearms', group: 'Fleet & equipment' },
  { view: 'settings', label: 'Settings', group: 'Settings & support' },
]

describe('Sidebar navigation state', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it('keeps exactly the route-derived item active and reports navigation immediately', () => {
    const onNavigate = jest.fn()
    const props = {
      items,
      activeView: 'dashboard',
      onNavigate,
      onLogout: jest.fn(),
    }
    const { rerender } = render(<Sidebar {...props} />)

    expect(screen.getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Approvals' })).not.toHaveAttribute('aria-current')

    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    expect(onNavigate).toHaveBeenCalledWith('schedule')

    rerender(<Sidebar {...props} activeView="schedule" />)
    expect(screen.getByRole('button', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
    expect(screen.getAllByRole('button', { current: 'page' })).toHaveLength(1)
  })

  it('allows an active group to collapse after automatic expansion', () => {
    const props = {
      items,
      activeView: 'analytics',
      onNavigate: jest.fn(),
      onLogout: jest.fn(),
    }
    const { rerender } = render(<Sidebar {...props} />)

    expect(screen.getByRole('button', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByRole('button', { name: 'Reports' }))

    expect(document.getElementById('sidebar-group-reports')).toHaveClass('hidden')
    expect(screen.getByRole('button', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Reports' })).toHaveAttribute('aria-expanded', 'false')

    rerender(<Sidebar {...props} items={[...items]} />)
    expect(screen.getByRole('button', { name: 'Reports' })).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('sidebar-group-reports')).toHaveClass('hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Reports' }))
    expect(screen.getByRole('button', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page')
    expect(document.getElementById('sidebar-group-reports')).not.toHaveClass('hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Operations' }))
    expect(document.getElementById('sidebar-group-operations')).toHaveClass('hidden')

    rerender(<Sidebar {...props} activeView="dashboard" />)
    expect(screen.getByRole('button', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Operations' })).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById('sidebar-group-operations')).not.toHaveClass('hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Operations' }))
    expect(screen.getByRole('button', { name: 'Operations' })).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('sidebar-group-operations')).toHaveClass('hidden')
  })

  it.each([
    ['Operations', 'operations'],
    ['Fleet & equipment', 'fleet-equipment'],
    ['Settings & support', 'settings-support'],
  ])('allows %s to expand and collapse independently of the active route', (groupName, groupId) => {
    render(
      <Sidebar
        items={items}
        activeView="analytics"
        onNavigate={jest.fn()}
        onLogout={jest.fn()}
      />,
    )

    const heading = screen.getByRole('button', { name: groupName })
    const groupItems = document.getElementById(`sidebar-group-${groupId}`)

    if (heading.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(heading)
    }
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    expect(groupItems).not.toHaveClass('hidden')

    fireEvent.click(heading)
    expect(heading).toHaveAttribute('aria-expanded', 'false')
    expect(groupItems).toHaveClass('hidden')
  })
})
