type NotificationHistoryControlsProps = {
  error: string
  nextCursor: string | null
  loadingMore: boolean
  hadMore: boolean
  loadMore: () => void
}

export function NotificationHistoryControls({
  error,
  nextCursor,
  loadingMore,
  hadMore,
  loadMore,
}: NotificationHistoryControlsProps) {
  if (!error && !hadMore) return null
  const canRequest = !loadingMore && Boolean(error || nextCursor)
  const label = loadingMore
    ? 'Loading older notifications…'
    : error
      ? 'Retry loading notifications'
      : nextCursor
        ? 'Load older notifications'
        : 'All notifications loaded'

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle p-3">
      <button
        type="button"
        className="soc-btn-neutral min-h-11 aria-disabled:opacity-60"
        aria-disabled={!canRequest}
        onClick={canRequest ? loadMore : undefined}
      >
        {label}
      </button>
      {error ? <p className="text-sm text-danger-text" role="alert">{error}</p> : null}
    </div>
  )
}
