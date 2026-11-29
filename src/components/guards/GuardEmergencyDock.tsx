import EmergencyContactsBar from './EmergencyContactsBar'
import PanicButton from './PanicButton'

interface GuardEmergencyDockProps {
  userId: string
  userDisplayName?: string
  siteName?: string
}

export default function GuardEmergencyDock(props: GuardEmergencyDockProps) {
  return (
    <div className="guard-emergency-dock">
      <EmergencyContactsBar />
      <PanicButton {...props} />
    </div>
  )
}
