import { can, Permission } from '../utils/permissions'
import { normalizeRole } from '../types/auth'

export const NAVIGATION_GROUPS = ['Operations', 'People & approvals', 'Fleet & equipment', 'Reports', 'Settings & support'] as const
type NavigationGroup = typeof NAVIGATION_GROUPS[number]

export interface NavItem {
  view: string
  label: string
  group: NavigationGroup
  permission?: Permission
}

export const MOBILE_BOTTOM_NAV_VIEWS = ['dashboard', 'approvals', 'schedule', 'inbox'] as const

export function getMobileBottomNavViews(items: Array<Pick<NavItem, 'view'>>): string[] {
  const hasApprovalAccess = items.some((item) => item.view === 'approvals')

  return MOBILE_BOTTOM_NAV_VIEWS.filter((view) => view !== 'approvals' || hasApprovalAccess)
}

export function groupNavigationItems<T extends { group?: string }>(items: T[]) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const name = item.group ?? ''
    const group = groups.get(name)
    if (group) group.push(item)
    else groups.set(name, [item])
  }
  const order = [...NAVIGATION_GROUPS, ...Array.from(groups.keys()).filter((name) => !NAVIGATION_GROUPS.some((group) => group === name))]
  return order.flatMap((name) => {
    const group = groups.get(name)
    return group ? [{ name, items: group }] : []
  })
}

const ELEVATED_NAV: Array<NavItem & { roles?: ('supervisor' | 'admin' | 'superadmin')[] }> = [
  { view: 'dashboard', label: 'Dashboard', group: 'Operations' },
  { view: 'schedule', label: 'Schedule', group: 'Operations' },
  { view: 'calendar', label: 'Calendar', group: 'Operations' },
  { view: 'operations-map', label: 'Live Operations Map', group: 'Operations' },
  { view: 'missions', label: 'Missions', group: 'Operations' },
  { view: 'requests', label: 'Requests', group: 'Operations', permission: 'manage_requests' },
  { view: 'approvals', label: 'Approvals', group: 'People & approvals', permission: 'approve_guards' },
  { view: 'manage', label: 'People & Resources', group: 'People & approvals' },
  { view: 'mdr-import', label: 'Import Agency Records (MDR)', group: 'People & approvals', roles: ['admin', 'superadmin'] },
  { view: 'trips', label: 'Trip Management', group: 'Fleet & equipment' },
  { view: 'armored-cars', label: 'Armored Cars', group: 'Fleet & equipment', permission: 'manage_armored_cars' },
  { view: 'firearms', label: 'Firearms', group: 'Fleet & equipment', permission: 'manage_firearms' },
  { view: 'allocation', label: 'Assign Equipment', group: 'Fleet & equipment', permission: 'manage_allocations' },
  { view: 'maintenance', label: 'Maintenance', group: 'Fleet & equipment', permission: 'manage_maintenance' },
  { view: 'dtr', label: 'Attendance & Time Records (DTR)', group: 'Reports', permission: 'view_analytics' },
  { view: 'analytics', label: 'Analytics', group: 'Reports', permission: 'view_analytics' },
  { view: 'performance', label: 'Guard Performance', group: 'Reports', permission: 'view_analytics' },
  { view: 'merit', label: 'Guard Evaluations', group: 'Reports', permission: 'manage_evaluations' },
  { view: 'documents', label: 'Documents', group: 'Reports' },
  { view: 'feedback-dashboard', label: 'Feedback', group: 'Reports', roles: ['superadmin'] },
  { view: 'audit', label: 'Activity History', group: 'Reports', permission: 'view_audit_logs', roles: ['superadmin'] },
  { view: 'settings', label: 'Settings', group: 'Settings & support' },
  { view: 'support', label: 'Support Tickets', group: 'Settings & support' },
]

interface NavOptions {
  homeView?: 'dashboard' | 'users' | 'overview'
}

export function getSidebarNav(roleInput: unknown, options: NavOptions = {}): NavItem[] {
  const role = normalizeRole(roleInput)
  if (!role || role === 'guard') return []

  const homeView = options.homeView ?? 'dashboard'
  return ELEVATED_NAV.flatMap(({ roles, ...item }) => {
    if (roles && !roles.includes(role)) return []
    if (item.permission && !can(role, item.permission)) return []
    return [{ ...item, view: item.view === 'dashboard' ? homeView : item.view }]
  })
}
