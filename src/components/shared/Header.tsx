import { FC, ReactNode } from 'react'
import { Menu } from 'lucide-react'
import SectionBadge from '../SectionBadge'
import type { User } from '../../context/AuthContext'
import HeaderGlobalActions from './HeaderGlobalActions'

interface HeaderProps {
  title: string
  badgeLabel?: string
  onLogout: () => void
  rightSlot?: ReactNode
  onMenuClick?: () => void
  navigationDrawerId?: string
  navigationDrawerOpen?: boolean
  user: User
  onNavigateToProfile?: () => void
  onNavigateToInbox?: () => void
  onNavigateToSettings?: () => void
  commandPaletteTrigger?: ReactNode
  tacticalAlertActive?: boolean
  onNavigateToTacticalAlert?: () => void
}

const Header: FC<HeaderProps> = ({ title, badgeLabel, onLogout, rightSlot, onMenuClick, navigationDrawerId, navigationDrawerOpen, user, onNavigateToProfile, onNavigateToInbox, onNavigateToSettings, commandPaletteTrigger, tacticalAlertActive, onNavigateToTacticalAlert }) => {
  return (
    <header className="relative isolate z-(--z-header) border-b border-border bg-surface/95 px-4 pb-2 backdrop-blur md:px-8 md:pb-4" style={{ paddingTop: 'calc(0.5rem + env(safe-area-inset-top, 0px))' }}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 md:min-h-12">
        {onMenuClick ? (
          <div className="col-start-1 row-start-1">
            <div className="lg:hidden"><button type="button" onClick={onMenuClick} className="soc-btn-utility min-w-11 p-2"
              aria-label="Toggle navigation menu" aria-haspopup={navigationDrawerId ? 'dialog' : undefined}
              aria-expanded={navigationDrawerId ? navigationDrawerOpen : undefined} aria-controls={navigationDrawerOpen ? navigationDrawerId : undefined}>
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button></div>
            <div className="hidden lg:block"><button type="button" onClick={onMenuClick} className="soc-btn-utility min-w-11 p-2" aria-label="Toggle navigation menu">
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button></div>
          </div>
        ) : null}
        <div className="col-span-3 row-start-2 flex min-w-0 flex-wrap items-center gap-x-3 md:col-span-1 md:col-start-2 md:row-start-1">
          <div className="min-w-0">
            <h1 className="m-0 wrap-anywhere text-lg leading-tight font-bold uppercase tracking-wide text-text-primary md:text-2xl">{title}</h1>
          </div>
          {badgeLabel && <div className="hidden md:block"><SectionBadge label={badgeLabel} /></div>}
        </div>
        <div className="col-span-2 col-start-2 row-start-1 min-w-0 justify-self-end md:col-span-1 md:col-start-3">
          <HeaderGlobalActions
            user={user}
            onLogout={onLogout}
            onNavigateToProfile={onNavigateToProfile}
            onNavigateToInbox={onNavigateToInbox}
            onNavigateToSettings={onNavigateToSettings}
            extraAction={rightSlot}
            commandPaletteTrigger={commandPaletteTrigger}
            tacticalAlertActive={tacticalAlertActive}
            onNavigateToTacticalAlert={onNavigateToTacticalAlert}
          />
        </div>
      </div>
    </header>
  )
}

export default Header

