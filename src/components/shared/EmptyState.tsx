import { FC, ElementType } from 'react'

interface EmptyStateProps {
  icon: ElementType;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}

const EmptyState: FC<EmptyStateProps> = ({ icon: Icon, title, subtitle, actionLabel, onAction }) => (
  <div className="animate-section-enter flex flex-col items-center gap-2 px-4 py-6 text-center sm:py-8">
    <Icon className="h-8 w-8 text-text-tertiary" aria-hidden="true" />
    <div role="status" aria-atomic="true">
      <h3 className="soc-section-title">{title}</h3>
      {subtitle && <p className="mt-1 max-w-sm text-sm text-text-secondary">{subtitle}</p>}
    </div>
    {actionLabel && onAction ? (
      <button type="button" onClick={onAction} className="soc-btn-primary min-h-11 px-4">
        {actionLabel}
      </button>
    ) : null}
  </div>
)

export default EmptyState;
