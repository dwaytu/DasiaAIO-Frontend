import { Play } from 'lucide-react'

export default function DisclosureArrow({ expanded = false, className = '' }: { expanded?: boolean; className?: string }) {
  return (
    <Play
      className={`size-4 shrink-0 ${expanded ? 'rotate-90' : ''} ${className}`}
      fill="currentColor"
      strokeWidth={0}
      aria-hidden="true"
    />
  )
}
