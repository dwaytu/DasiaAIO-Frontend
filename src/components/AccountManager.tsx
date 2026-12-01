import ControlTooltip from './shared/ControlTooltip'
import { FC, Ref, useMemo, useState } from 'react'
import type { User } from '../context/AuthContext'

interface AccountManagerProps {
  user: User
  onLogout: () => void
  onNavigateToProfile?: () => void
  onNavigateToSettings?: () => void
  isOpen?: boolean
  onToggle?: () => void
  onClose?: () => void
  buttonRef?: Ref<HTMLButtonElement>
}

const AccountManager: FC<AccountManagerProps> = ({ user, onLogout, onNavigateToProfile, onNavigateToSettings, isOpen, onToggle, onClose, buttonRef }) => {
  const [internalOpen, setInternalOpen] = useState(false)
  const resolvedOpen = isOpen ?? internalOpen

  const setOpen = (next: boolean) => {
    if (typeof isOpen === 'boolean') {
      if (next) {
        onToggle?.()
      } else {
        onClose?.()
      }
      return
    }

    setInternalOpen(next)
  }

  const initials = useMemo(() => {
    if (user.fullName) {
      const names = user.fullName.split(' ')
      if (names.length >= 2) {
        return `${names[0][0]}${names[names.length - 1][0]}`.toUpperCase()
      }
      return user.fullName.substring(0, 2).toUpperCase()
    }
    return user.username.substring(0, 2).toUpperCase()
  }, [user.fullName, user.username])

  const getRoleBadgeClass = () => {
    switch (user.role) {
      case 'admin':
        return 'soc-role-chip soc-role-chip-admin'
      case 'guard':
        return 'soc-role-chip soc-role-chip-guard'
      default:
        return 'soc-role-chip'
    }
  }

  return (
    <div className="relative z-(--z-floating)">
      <ControlTooltip text="Profile menu">
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen(!resolvedOpen)}
          className="soc-header-control group gap-2 transition-colors motion-reduce:transition-none"
          aria-haspopup="dialog"
          aria-expanded={resolvedOpen}
        >
          <div aria-hidden="true" className="soc-avatar-gradient w-8 h-8 md:w-9 md:h-9 rounded-full flex items-center justify-center text-white font-bold text-xs md:text-sm shadow-md overflow-hidden shrink-0">
            {user.profilePhoto ? (
              <img src={user.profilePhoto} alt="" className="w-full h-full object-cover" />
            ) : (
              initials
            )}
          </div>
          <span className="sr-only">Open profile menu</span>

          <svg
            className={`w-4 h-4 transition-transform ${resolvedOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </ControlTooltip>

      {resolvedOpen && (
        <div className="soc-dropdown-surface absolute right-0 z-(--z-floating) mt-2 w-72 max-w-[calc(100vw-1rem)] rounded py-2 animate-fade-in md:w-80" role="dialog" aria-label="Profile menu">
          <div className="px-4 py-3 border-b border-border">
            <div className="flex items-center gap-3">
              <div aria-hidden="true" className="soc-avatar-gradient w-12 h-12 rounded-full flex items-center justify-center text-white font-bold text-base shadow-md overflow-hidden shrink-0">
                {user.profilePhoto ? (
                  <img src={user.profilePhoto} alt="Profile" className="w-full h-full object-cover" />
                ) : (
                  initials
                )}
              </div>
              
              <div className="flex-1 min-w-0">
                <h3 className="font-bold text-sm truncate text-text-primary">{user.fullName || user.username}</h3>
                <p className="text-xs truncate text-text-secondary">{user.email}</p>
                <span className={getRoleBadgeClass()}>
                  {user.role.toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          <div className="py-1">
            {onNavigateToProfile && (
              <button
                onClick={() => {
                  onNavigateToProfile()
                  onClose?.()
                  if (typeof isOpen !== 'boolean') {
                    setInternalOpen(false)
                  }
                }}
                className="soc-menu-item w-full px-4 py-2 text-left text-sm flex items-center gap-3"
              >
                <svg className="w-4 h-4 soc-icon-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <span>My Profile</span>
              </button>
            )}

            {onNavigateToSettings && (
              <button
                onClick={() => {
                  onNavigateToSettings()
                  onClose?.()
                  if (typeof isOpen !== 'boolean') {
                    setInternalOpen(false)
                  }
                }}
                className="soc-menu-item w-full px-4 py-2 text-left text-sm flex items-center gap-3"
              >
                <svg className="w-4 h-4 soc-icon-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                <span>Settings</span>
              </button>
            )}

            <button
              onClick={() => {
                onClose?.()
                if (typeof isOpen !== 'boolean') {
                  setInternalOpen(false)
                }
                onLogout()
              }}
              className="soc-menu-item soc-menu-item-danger w-full px-4 py-2 text-left text-sm flex items-center gap-3 font-semibold"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span>Logout</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default AccountManager
