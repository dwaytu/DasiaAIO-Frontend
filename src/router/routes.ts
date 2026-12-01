export const ROUTES = {
  LOGIN: '/login',
  DASHBOARD: '/dashboard',
  OVERVIEW: '/overview',
  FEEDBACK: '/feedback',
  FEEDBACK_DASHBOARD: '/feedback-dashboard',
  CALENDAR: '/calendar',
  PERFORMANCE: '/performance',
  DTR: '/dtr',
  MERIT: '/merit',
  FIREARMS: '/firearms',
  DOCUMENTS: '/documents',
  FIREARM_COMPLIANCE: '/firearms/compliance',
  GUARD_COMPLIANCE: '/guards/compliance',
  ALLOCATION: '/allocation',
  PERMITS: '/permits',
  MAINTENANCE: '/maintenance',
  ARMORED_CARS: '/armored-cars',
  PROFILE: '/profile',
  SETTINGS: '/settings',
  ANALYTICS: '/analytics',
  AUDIT: '/audit',
  SHIFT_SWAPS: '/shift-swaps',
  NOTIFICATIONS: '/notifications',
  SUPPORT: '/support',
  REQUESTS: '/requests',
  MDR_IMPORT: '/mdr-import',
  APPROVALS: '/approvals',
  SCHEDULE: '/schedule',
  MISSIONS: '/missions',
  TRIPS: '/trips',
  INBOX: '/inbox',
  MANAGE: '/manage',
  OPERATIONS_MAP: '/operations-map',
} as const

export const FIREARM_DOCUMENTS_URL = `${ROUTES.DOCUMENTS}?report=firearms`
export const VEHICLE_MAINTENANCE_URL = `${ROUTES.MAINTENANCE}?asset=armored-cars`

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES]

const PAGE_TITLES: Record<RoutePath, string> = {
  '/login': 'Sign in',
  '/dashboard': 'Command Center',
  '/overview': 'Guard Mission',
  '/feedback': 'Feedback',
  '/feedback-dashboard': 'Feedback Intelligence',
  '/calendar': 'Calendar',
  '/performance': 'Guard Performance',
  '/dtr': 'Daily Time Record',
  '/merit': 'Merit Score',
  '/firearms': 'Firearm Inventory',
  '/documents': 'Compliance Documents',
  '/firearms/compliance': 'Firearm Documents',
  '/guards/compliance': 'Guard Documents',
  '/allocation': 'Assign Equipment',
  '/permits': 'Firearm Permits',
  '/maintenance': 'Maintenance',
  '/armored-cars': 'Armored Cars',
  '/profile': 'Profile',
  '/settings': 'Settings',
  '/analytics': 'Analytics',
  '/audit': 'Activity History',
  '/shift-swaps': 'Calendar',
  '/notifications': 'Inbox',
  '/support': 'Support',
  '/requests': 'Operational Requests',
  '/mdr-import': 'Import Agency Records',
  '/approvals': 'Approvals',
  '/schedule': 'Schedule',
  '/missions': 'Mission Assignment',
  '/trips': 'Trip Management',
  '/inbox': 'Inbox',
  '/manage': 'People & Resources',
  '/operations-map': 'Operations Map',
}

export function workspaceTitle(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path.startsWith('/mdr-import/')) return 'Review Agency Records'
  return Object.prototype.hasOwnProperty.call(PAGE_TITLES, path)
    ? PAGE_TITLES[path as RoutePath]
    : 'Workspace'
}

/**
 * Maps legacy activeView string keys (used in App.tsx's setActiveView/viewRegistry)
 * to the new URL-based route paths.
 *
 * Keys here match the string literals passed to setActiveView() throughout
 * App.tsx and SuperadminDashboard.tsx. Legacy notifications intent now resolves
 * to inbox to avoid dead-end routing.
 */
export const VIEW_TO_ROUTE: Record<string, RoutePath> = {
  'dashboard': ROUTES.DASHBOARD,
  'overview': ROUTES.OVERVIEW,
  'feedback': ROUTES.FEEDBACK,
  'feedback-dashboard': ROUTES.FEEDBACK_DASHBOARD,
  'calendar': ROUTES.CALENDAR,
  'performance': ROUTES.PERFORMANCE,
  'dtr': ROUTES.DTR,
  'merit': ROUTES.MERIT,
  'firearms': ROUTES.FIREARMS,
  'documents': ROUTES.DOCUMENTS,
  'firearm-compliance': ROUTES.FIREARM_COMPLIANCE,
  'guard-compliance': ROUTES.GUARD_COMPLIANCE,
  'allocation': ROUTES.ALLOCATION,
  'permits': ROUTES.PERMITS,
  'maintenance': ROUTES.MAINTENANCE,
  'armored-cars': ROUTES.ARMORED_CARS,
  'profile': ROUTES.PROFILE,
  'settings': ROUTES.SETTINGS,
  'analytics': ROUTES.ANALYTICS,
  'audit-log': ROUTES.AUDIT,
  'shift-swaps': ROUTES.SHIFT_SWAPS,
  'notifications': ROUTES.INBOX,
  'support': ROUTES.SUPPORT,
  'requests': ROUTES.REQUESTS,
  'mdr-import': ROUTES.MDR_IMPORT,
  'approvals': ROUTES.APPROVALS,
  'schedule': ROUTES.SCHEDULE,
  'missions': ROUTES.MISSIONS,
  'trips': ROUTES.TRIPS,
  'inbox': ROUTES.INBOX,
  'manage': ROUTES.MANAGE,
  'operations-map': ROUTES.OPERATIONS_MAP,
}

/**
 * URL-accessible elevated routes that are intentionally excluded from the elevated sidebar.
 * These paths are surfaced through header actions, role-specific deep links, or alias redirects.
 */
export const ELEVATED_URL_ONLY_ROUTES: RoutePath[] = [
  ROUTES.INBOX,
  ROUTES.PROFILE,
  ROUTES.SHIFT_SWAPS,
  ROUTES.NOTIFICATIONS,
  ROUTES.PERMITS,
]
