const updateTime = new Intl.DateTimeFormat('en-PH', {
  hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila',
})

export default function ReportUpdateStatus({ updatedAt, loading, error }: {
  updatedAt: number | null
  loading: boolean
  error?: string
}) {
  if (updatedAt === null) return null

  return (
    <p className="text-xs text-text-secondary print:hidden">
      {loading ? 'Updating · ' : error ? 'Showing previous results · ' : ''}
      Last updated <time dateTime={new Date(updatedAt).toISOString()}>{updateTime.format(updatedAt)} PHT</time>
    </p>
  )
}
