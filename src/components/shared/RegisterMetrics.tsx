interface RegisterMetric {
  label: string
  value: string | number
}

export default function RegisterMetrics({ name, metrics }: { name: string; metrics: RegisterMetric[] }) {
  return (
    <dl aria-label={name} className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-text-secondary">
      {metrics.map(({ label, value }) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt>{label}</dt>
          <dd className="font-semibold tabular-nums text-text-primary">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
