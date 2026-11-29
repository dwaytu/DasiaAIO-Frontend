import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE_URL } from '../config'
import { normalizeRole } from '../types/auth'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { isTripInProgress } from '../utils/tripManagement'
import { useAuth } from './useAuth'
import { fetchTodayOpsShifts, type OpsShift } from './useOpsShifts'

export interface OpsSummary {
  activeGuardsOnDuty: number
  totalApprovedGuards: number | null
  guardsAbsentToday: number
  pendingGuardApprovals: number
  firearmsCurrentlyIssued: number
  overdueFirearmReturns: number
  activeArmoredCarTrips: number
  vehiclesInMaintenance: number
  expiringGuardPermits: number
}

interface OperationalRow { status?: unknown; id?: string; license_plate?: string }

function operationalRows(response: unknown, keys: string[], label: string): OperationalRow[] {
  const payload = response && typeof response === 'object' ? response as Record<string, unknown> : {}
  const rows: unknown = Array.isArray(response) ? response : keys.map((key) => payload[key]).find(Array.isArray)
  if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error(`Unexpected response for ${label}.`)
  }
  return rows
}

export function useOpsSummary() {
  const { user } = useAuth()
  const viewerRole = normalizeRole(user?.role)
  const canApproveGuards = viewerRole === 'admin' || viewerRole === 'superadmin'
  const [summary, setSummary] = useState<OpsSummary>({
    activeGuardsOnDuty: 0,
    totalApprovedGuards: null,
    guardsAbsentToday: 0,
    pendingGuardApprovals: 0,
    firearmsCurrentlyIssued: 0,
    overdueFirearmReturns: 0,
    activeArmoredCarTrips: 0,
    vehiclesInMaintenance: 0,
    expiringGuardPermits: 0,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [degradedSources, setDegradedSources] = useState<string[]>([])
  const [lastUpdated, setLastUpdated] = useState('')
  const [alertsCheckedAt, setAlertsCheckedAt] = useState<number | null>(null)
  const [shiftFeed, setShiftFeed] = useState<{ shifts: OpsShift[]; lastUpdated: string; error: string }>({ shifts: [], lastUpdated: '', error: '' })
  const [fleet, setFleet] = useState<OperationalRow[]>([])
  const hasLoadedOnceRef = useRef(false)
  const current = useRef<{ promise: Promise<void>; signal: AbortSignal } | null>(null)
  const lifetime = useRef<AbortController | null>(null)

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoading(true)
      }
      const headers = getAuthHeaders()

      const read = (path: string, keys: string[], label: string) =>
        fetchJsonOrThrow<unknown>(`${API_BASE_URL}/api/${path}`, { headers, signal }, `Failed to load ${label}`)
          .then((response) => operationalRows(response, keys, label))

      const labels = ['shift coverage', 'guard approvals', 'approved guards', 'active firearm allocations',
        'overdue firearm returns', 'active armored car trips', 'fleet maintenance', 'expiring guard permits']
      const results = await Promise.allSettled([
        fetchTodayOpsShifts(signal),
        canApproveGuards ? read('users/pending-approvals', ['users'], labels[1]) : Promise.resolve([]),
        read('guards', ['guards'], labels[2]),
        read('firearm-allocations/active', ['allocations', 'activeAllocations'], labels[3]),
        read('firearm-allocations/overdue', ['overdueAllocations', 'allocations'], labels[4]),
        read('trips', ['trips'], labels[5]),
        read('armored-cars', ['armored_cars', 'vehicles'], labels[6]),
        read('guard-firearm-permits/expiring', ['expiringPermits', 'permits'], labels[7]),
      ] as const)

      if (signal?.aborted) return

      const [shifts, approvals, guards, activeAllocations, overdueAllocations, trips, vehicles, expiringPermits] =
        results.map((result) => result.status === 'fulfilled' ? result.value : null)
      const failedSources = labels.filter((_, index) => results[index].status === 'rejected')
      if (results[6].status === 'fulfilled') setFleet(results[6].value)
      const shiftResult = results[0]
      const checkedAt = Date.now()
      const checkedTime = new Date(checkedAt).toLocaleTimeString()
      setShiftFeed((previous) => shiftResult.status === 'fulfilled'
        ? { shifts: shiftResult.value, lastUpdated: checkedTime, error: '' }
        : { ...previous, error: 'Could not load today’s shifts.' })

      setSummary((previous) => ({
        activeGuardsOnDuty: shifts !== null
          ? shifts.filter((shift) => shift.status === 'in_progress').length
          : previous.activeGuardsOnDuty,
        totalApprovedGuards: guards !== null ? guards.length : previous.totalApprovedGuards,
        guardsAbsentToday: shifts !== null
          ? shifts.filter((shift) => shift.status === 'absent' || shift.status === 'no_show').length
          : previous.guardsAbsentToday,
        pendingGuardApprovals: approvals !== null
          ? approvals.length
          : previous.pendingGuardApprovals,
        firearmsCurrentlyIssued: activeAllocations !== null
          ? activeAllocations.length
          : previous.firearmsCurrentlyIssued,
        overdueFirearmReturns: overdueAllocations !== null
          ? overdueAllocations.length
          : previous.overdueFirearmReturns,
        activeArmoredCarTrips: trips !== null
          ? trips.filter((trip) => isTripInProgress(typeof trip.status === 'string' ? trip.status : undefined)).length
          : previous.activeArmoredCarTrips,
        vehiclesInMaintenance: vehicles !== null
          ? vehicles.filter((vehicle) => vehicle.status === 'maintenance').length
          : previous.vehiclesInMaintenance,
        expiringGuardPermits: expiringPermits !== null
          ? expiringPermits.length
          : previous.expiringGuardPermits,
      }))

      setDegradedSources(failedSources)
      setError(failedSources.length > 0
        ? `Operational summary is incomplete: ${failedSources.join(', ')}`
        : '')
      if (failedSources.length === 0) setLastUpdated(checkedTime)
      setAlertsCheckedAt(shifts !== null && overdueAllocations !== null
        ? checkedAt
        : null)
    } catch (err) {
      if (signal?.aborted) return
      setAlertsCheckedAt(null)
      setDegradedSources(['operational summary'])
      setError(err instanceof Error ? err.message : 'Failed to load command summary')
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
        hasLoadedOnceRef.current = true
      }
    }
  }, [canApproveGuards])

  const refresh = useCallback(() => {
    const signal = lifetime.current?.signal
    if (!signal || signal.aborted) return Promise.resolve()
    if (current.current?.signal === signal) return current.current.promise
    const request = load(signal).finally(() => {
      if (current.current?.promise === request) current.current = null
    })
    current.current = { promise: request, signal }
    return request
  }, [load])

  const refreshAfterWrite = useCallback(async () => {
    const session = lifetime.current
    if (current.current) await current.current.promise
    if (session === lifetime.current) await refresh()
  }, [refresh])

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    void refresh()
    return () => {
      controller.abort()
      lifetime.current = null
    }
  }, [refresh])

  return {
    summary,
    loading,
    error,
    degraded: degradedSources.length > 0,
    degradedSources,
    lastUpdated,
    alertsCheckedAt,
    shiftFeed,
    fleet,
    refresh,
    refreshAfterWrite,
  }
}
