import type { ButtonHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import ControlTooltip from './ControlTooltip'

interface IconActionProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon
  label: string
  tooltip?: string
}

export default function IconAction({ icon: Icon, label, tooltip = label, className = '', type = 'button', ...props }: IconActionProps) {
  return (
    <ControlTooltip text={tooltip}>
      <button {...props} type={type} className={`soc-btn-neutral soc-icon-action ${className}`} aria-label={label}>
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      </button>
    </ControlTooltip>
  )
}
