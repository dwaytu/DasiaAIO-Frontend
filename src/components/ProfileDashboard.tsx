import { FC, useState } from 'react'
import type { User } from '../context/AuthContext'
import { ArrowLeft } from 'lucide-react'
import OperationalShell from './layout/OperationalShell'
import { getSidebarNav } from '../config/navigation'
import ProfileModalContent from './profile/ProfileModalContent'

interface ProfileDashboardProps {
  user: User
  onLogout: () => void
  onBack: () => void
  onViewChange?: (view: string) => void
  activeView?: string
  onProfilePhotoUpdate?: (photoUrl: string) => void
}

const ProfileDashboard: FC<ProfileDashboardProps> = ({ user, onLogout, onBack, onViewChange, activeView, onProfilePhotoUpdate }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  return (
    <OperationalShell
      user={user}
      title="PROFILE"
      navItems={getSidebarNav(user.role)}
      activeView={activeView || 'profile'}
      onNavigate={(view) => onViewChange?.(view)}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={onBack}
      rightSlot={
        <button
          type="button"
          aria-label="Back"
          onClick={onBack}
          className="soc-btn-secondary min-w-11"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span className="hidden md:inline">Back</span>
        </button>
      }
    >
      <ProfileModalContent user={user} mode="page" onProfilePhotoUpdate={onProfilePhotoUpdate} />
    </OperationalShell>
  )
}

export default ProfileDashboard
