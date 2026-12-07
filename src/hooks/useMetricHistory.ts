import { useEffect, useRef, useState } from 'react'

export interface MetricReading {
  checkedAt: number
  value: number
}

export function useMetricHistory(checkedAt: number | null, value: number | null) {
  const [readings, setReadings] = useState<MetricReading[]>([])
  const lastCheck = useRef<number | null>(null)

  useEffect(() => {
    if (checkedAt === null || lastCheck.current === checkedAt) return
    lastCheck.current = checkedAt
    if (value === null) return
    setReadings(previous => [...previous.slice(-6), { checkedAt, value }])
  }, [checkedAt, value])

  return readings
}
