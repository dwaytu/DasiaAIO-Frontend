import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { OperationalEventProvider } from '../../context/OperationalEventContext'
import { ClipboardCheck, ShieldAlert, Siren, TimerReset, UserRoundCheck, Wrench } from 'lucide-react'
import SectionPanel from './SectionPanel'
import QuickActionsPanel, { QuickActionItem } from './QuickActionsPanel'
import OperationalSummaryStrip from './OperationalSummaryStrip'
import AttentionQueue, { AttentionItem } from './AttentionQueue'

import LiveOperationsFeed, { LiveFeedItem } from './LiveOperationsFeed'
import IncidentAlertFeed from './IncidentAlertFeed'
import SosAlertDialog from './SosAlertDialog'
import PredictiveAlertsPanel from './PredictiveAlertsPanel'
import GuardAbsencePredictionPanel from './GuardAbsencePredictionPanel'
import ReplacementSuggestionPanel from './ReplacementSuggestionPanel'
import ShiftReliefQueue from './ShiftReliefQueue'
import PostCheckOperations from './PostCheckOperations'
import VehicleMaintenancePredictionPanel from './VehicleMaintenancePredictionPanel'
import IncidentSeverityMonitoringPanel from './IncidentSeverityMonitoringPanel'
import TodaysShiftOperations from './TodaysShiftOperations'
import GuardDeploymentOverview from './GuardDeploymentOverview'
import FirearmsStatusPanel from './FirearmsStatusPanel'
import SystemStatusBanner from './SystemStatusBanner'
import SectionHeader from './ui/SectionHeader'
import StatusBadge from './ui/StatusBadge'
import MetricStatCard from './ui/MetricStatCard'
import { DashboardLoadingState } from './ui/DashboardLoadingState'
import { formatCompactNumber, formatRatioLabel } from '../../utils/numberFormat'
import { useOpsSummary } from '../../hooks/useOpsSummary'
import { getOpsAlerts } from '../../hooks/useOpsAlerts'
import { useOpsShifts } from '../../hooks/useOpsShifts'
import { useOpsAssets } from '../../hooks/useOpsAssets'
import { useServiceHealth } from '../../hooks/useServiceHealth'
import { useIncidents } from '../../hooks/useIncidents'
import { useMetricHistory } from '../../hooks/useMetricHistory'
import { usePredictiveAlerts } from '../../hooks/usePredictiveAlerts'
import { useGuardAbsencePrediction } from '../../hooks/useGuardAbsencePrediction'
import { useAuth } from '../../hooks/useAuth'
import { can } from '../../utils/permissions'
import { useVehicleMaintenancePrediction } from '../../hooks/useVehicleMaintenancePrediction'
import { resolveIncidentSiteName } from '../../utils/incidentSite'

interface CommandCenterDashboardProps {
  quickActions: QuickActionItem[]
  onNavigate?: (view: string) => void
}

const humanizeStatus = (status: string): string => {
  const map: Record<string, string> = {
    open: 'Open',
    investigating: 'Under Investigation',
    resolved: 'Resolved',
    closed: 'Closed',
    pending: 'Pending Review',
  }
  return map[status?.toLowerCase()] || status
}

function eventSortTime(timestamp?: string): number {
  const time = Date.parse(timestamp ?? '')
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER
}

function focusQueueSection(id: string) {
  const section = document.getElementById(id)
  section?.focus({ preventScroll: true })
  section?.scrollIntoView({ block: 'start' })
}

const CommandCenterDashboard: FC<CommandCenterDashboardProps> = ({ quickActions, onNavigate }) => {
  const { user } = useAuth()
  const summaryState = useOpsSummary()
  const shiftsState = useOpsShifts()
  const assetsState = useOpsAssets()
  const serviceState = useServiceHealth()
  const incidentsState = useIncidents()
  const predictiveAlertsState = usePredictiveAlerts()
  const guardAbsencePredictionState = useGuardAbsencePrediction()
  const vehicleMaintenancePredictionState = useVehicleMaintenancePrediction()
  const [clock, setClock] = useState(() => new Date())
  const manualRefresh = useRef<AbortController | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lastRefresh, setLastRefresh] = useState('')
  const [dismissedFeedIds, setDismissedFeedIds] = useState<Set<string>>(new Set())
  const [dismissedSosIds, setDismissedSosIds] = useState<Set<string>>(new Set())

  const handleFocusMap = useCallback((latitude: number, longitude: number) => {
    try {
      window.sessionStorage.setItem('sentinel:pending-map-focus', JSON.stringify({ latitude, longitude }))
    } catch {
      // Navigation still works when browser storage is unavailable.
    }
    onNavigate?.('operations-map')
  }, [onNavigate])

  const summary = summaryState.summary
  const alerts = useMemo(() => getOpsAlerts(summary), [summary])
  const operationalAlertCount = alerts.filter((alert) => alert.severity !== 'info').length
  const now = summaryState.lastUpdated || '--'
  const staleNote = `Last updated ${now}`
  const isBootstrapping =
    summaryState.loading &&
    shiftsState.loading &&
    assetsState.loading &&
    incidentsState.loading &&
    predictiveAlertsState.loading

  const unavailableSources = [
    ...summaryState.degradedSources,
    ...(shiftsState.error && !summaryState.degradedSources.includes('shift coverage') ? ['today’s shifts'] : []),
    ...(incidentsState.error ? ['incidents'] : []),
    ...(assetsState.error ? ['asset inventory'] : []),
  ]

  useEffect(() => () => manualRefresh.current?.abort(), [])

  const refreshCommandData = async () => {
    if (manualRefresh.current) return
    const controller = new AbortController()
    manualRefresh.current = controller
    setRefreshing(true)
    await Promise.allSettled([
      summaryState.refresh(controller.signal),
      shiftsState.refresh(),
      assetsState.refresh(controller.signal),
      incidentsState.refresh(controller.signal),
      serviceState.refresh(controller.signal),
    ])
    manualRefresh.current = null
    if (controller.signal.aborted) return
    setLastRefresh(new Date().toLocaleTimeString())
    setRefreshing(false)
  }

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let isCancelled = false

    const runRefreshCycle = async () => {
      const refreshTasks: Array<() => Promise<void> | void> = [
        summaryState.refresh,
        shiftsState.refresh,
        assetsState.refresh,
        incidentsState.refresh,
        predictiveAlertsState.refresh,
        guardAbsencePredictionState.refresh,
        vehicleMaintenancePredictionState.refresh,
      ]

      for (const refreshTask of refreshTasks) {
        if (isCancelled || manualRefresh.current) return
        try {
          await Promise.resolve(refreshTask())
        } catch {
          // Individual modules already surface their own error state.
        }
      }

    }

    const refresher = window.setInterval(() => {
      void runRefreshCycle()
    }, 15000)

    return () => {
      isCancelled = true
      window.clearInterval(refresher)
    }
  }, [summaryState.refresh, shiftsState.refresh, assetsState.refresh, incidentsState.refresh, predictiveAlertsState.refresh, guardAbsencePredictionState.refresh, vehicleMaintenancePredictionState.refresh])

  const serviceStatuses = [
    serviceState.services.database,
    serviceState.services.apiGateway,
    serviceState.services.monitoringNodes,
  ]
  const onlineServices = serviceStatuses.filter((status) => status === 'online').length
  const totalServices = serviceStatuses.length
  const serviceHistory = useMetricHistory(serviceState.services.checkedAt, onlineServices)
  const alertHistory = useMetricHistory(summaryState.alertsCheckedAt, operationalAlertCount)
  const incidentHistory = useMetricHistory(incidentsState.error ? null : incidentsState.receivedAt, incidentsState.activeCount)
  const healthKnown = serviceState.services.checkedAt !== null
  const systemHealthState = !healthKnown ? 'unknown' : onlineServices < totalServices ? 'warning' : 'operational'
  const systemStatus = systemHealthState === 'unknown' ? 'Unavailable' : systemHealthState === 'warning' ? 'Degraded' : 'Operational'
  const activeIncidents = incidentsState.activeCount
  const guardsCapacity = summary.totalApprovedGuards
  const displayShifts = shiftsState.shifts
  const displayIncidents = incidentsState.incidents
  const displayGuardPredictions = guardAbsencePredictionState.predictions
  const displayVehiclePredictions = vehicleMaintenancePredictionState.predictions

  const sosIncident = useMemo(
    () => displayIncidents
      .filter((incident) => incident.status !== 'resolved' && incident.title.toLowerCase().includes('sos emergency'))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .find((incident) => !dismissedSosIds.has(incident.id)) || null,
    [dismissedSosIds, displayIncidents],
  )

  const handleDismissFeedItem = useCallback((itemId: string) => {
    setDismissedFeedIds((previous) => {
      const next = new Set(previous)
      next.add(itemId)
      return next
    })
  }, [])

  const handleDismissSos = useCallback((incidentId: string) => {
    setDismissedSosIds((previous) => {
      const next = new Set(previous)
      next.add(incidentId)
      return next
    })
  }, [])

  const handleIncidentStatusUpdate = useCallback(async (incidentId: string, status: 'investigating' | 'resolved') => {
    await incidentsState.updateStatus(incidentId, status)
  }, [incidentsState.updateStatus])

  const liveOperationsItems = useMemo<LiveFeedItem[]>(() => {
    const items: LiveFeedItem[] = []

    displayShifts.slice(0, 4).forEach((shift: any, index: number) => {
      const guardName = shift.guard_name || shift.guard_username || 'Guard'
      const site = shift.client_site || 'assigned post'
      const status = (shift.status || '').toLowerCase()

      if (status === 'in_progress') {
        items.push({
          id: `shift-in-${shift.id || index}`,
          category: 'guard',
          timestamp: shift.updated_at,
          description: `${guardName} is currently deployed at ${site}.`,
        })
      } else if (status === 'scheduled') {
        items.push({
          id: `shift-sch-${shift.id || index}`,
          category: 'guard',
          timestamp: shift.start_time || shift.startTime,
          description: `${guardName} scheduled for ${site}.`,
        })
      }
    })

    assetsState.vehicles.slice(0, 3).forEach((vehicle: any, index: number) => {
      const status = (vehicle.status || '').toLowerCase()
      const plate = vehicle.license_plate || vehicle.id || `Fleet-${index + 1}`
      if (status === 'dispatched' || status === 'on_mission' || status === 'active') {
        items.push({
          id: `veh-active-${vehicle.id || index}`,
          category: 'vehicle',
          description: `Armored vehicle ${plate} is active in field operations.`,
        })
      }
    })

    displayIncidents.slice(0, 4).forEach((incident) => {
      items.push({
        id: `incident-${incident.id}`,
        category: incident.status === 'resolved' ? 'system' : 'mission',
        timestamp: incident.created_at,
        description: `${incident.title} reported at ${resolveIncidentSiteName(incident, displayShifts)}.`,
      })
    })

    assetsState.firearms.slice(0, 2).forEach((firearm: any, index: number) => {
      if ((firearm.status || '').toLowerCase() === 'issued') {
        items.push({
          id: `firearm-issued-${firearm.id || index}`,
          category: 'equipment',
          description: `Firearm ${firearm.serial_number || firearm.id || 'asset'} is currently issued.`,
        })
      }
    })

    return items.slice(0, 12)
  }, [assetsState.firearms, assetsState.vehicles, displayIncidents, displayShifts])

  const visibleLiveOperationsItems = useMemo(
    () => liveOperationsItems
      .filter((item) => !dismissedFeedIds.has(item.id))
      .sort((a, b) => eventSortTime(a.timestamp) - eventSortTime(b.timestamp)),
    [dismissedFeedIds, liveOperationsItems],
  )

  const incidentAlerts = useMemo(() => {
    const severityOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 }

    const incidentDriven = displayIncidents
      .filter((incident) => incident.status !== 'resolved')
      .map((incident) => ({
        id: `incident-alert-${incident.id}`,
        incidentId: incident.id,
        incidentStatus: incident.status,
        severity: (incident.priority === 'critical'
          ? 'critical'
          : incident.priority === 'high'
            ? 'warning'
            : 'info') as 'critical' | 'warning' | 'info',
        title: incident.title,
        detail: `${resolveIncidentSiteName(incident, displayShifts)} - ${humanizeStatus(incident.status)}`,
        createdAt: incident.created_at || '',
        isPanic: incident.title?.includes('SOS EMERGENCY') ?? false,
      }))

    const combined = [...incidentDriven, ...alerts.map(a => ({ ...a, createdAt: a.createdAt ?? '', isPanic: a.isPanic ?? false }))]

    combined.sort((a, b) => {
      if (a.isPanic && !b.isPanic) return -1
      if (!a.isPanic && b.isPanic) return 1
      const sevDiff = (severityOrder[a.severity] ?? 2) - (severityOrder[b.severity] ?? 2)
      if (sevDiff !== 0) return sevDiff
      if (a.createdAt && b.createdAt) return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      return 0
    })

    return combined.slice(0, 25)
  }, [alerts, displayIncidents, displayShifts])

  const chronologicalIncidentAlerts = useMemo(
    () => [...incidentAlerts].sort((a, b) => eventSortTime(a.createdAt) - eventSortTime(b.createdAt)),
    [incidentAlerts],
  )
  const urgentAlerts = incidentAlerts.filter((item) => item.severity === 'critical' || item.isPanic)
  const incidentsUnavailable = Boolean(incidentsState.error) || incidentsState.receivedAt === null
  const summaryReady = Boolean(summaryState.lastUpdated)
  const guardCountKnown = summaryReady && !summaryState.degradedSources.includes('shift coverage')
  const missionCountKnown = summaryReady && !summaryState.degradedSources.includes('active armored car trips')
  const triageDegraded = !summaryReady || summaryState.degraded || incidentsUnavailable || Boolean(shiftsState.error)
  const threatLevel = urgentAlerts.length > 0 || operationalAlertCount >= 3 || summary.guardsAbsentToday > 0
    ? 'High'
    : triageDegraded ? 'Unavailable' : operationalAlertCount > 0 ? 'Medium' : 'Low'
  const canManageCoverage = can(user?.role, 'manage_schedules')
  const canReviewApprovals = can(user?.role, 'approve_guards')
  const canViewAudit = can(user?.role, 'view_audit_logs')

  useEffect(() => {
    const active = Boolean(sosIncident) || incidentAlerts.some((incident) => incident.severity === 'critical' || incident.isPanic)
    window.dispatchEvent(new CustomEvent('sentinel:tactical-alert', { detail: { active } }))
    return () => {
      window.dispatchEvent(new CustomEvent('sentinel:tactical-alert', { detail: { active: false } }))
    }
  }, [incidentAlerts, sosIncident])

  const attentionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = []
    const uncoveredPosts = displayShifts.filter((shift) => shift.coverage_needed)
    if (uncoveredPosts.length > 0) {
      items.push({
        id: 'uncovered-posts',
        title: `${uncoveredPosts.length} ${uncoveredPosts.length === 1 ? 'post needs' : 'posts need'} coverage`,
        detail: uncoveredPosts.map((shift) => shift.client_site || 'Unassigned site').slice(0, 3).join(', '),
        priority: 'urgent',
        icon: UserRoundCheck,
        actionLabel: 'Open shift relief',
        onAction: canManageCoverage ? () => focusQueueSection('command-shift-relief') : undefined,
      })
    }
    const missedCheckIns = displayShifts.filter((shift) => shift.missed_check_in)
    if (missedCheckIns.length > 0) {
      items.push({
        id: 'missed-check-ins',
        title: `${missedCheckIns.length} missed check-in${missedCheckIns.length === 1 ? '' : 's'}`,
        detail: missedCheckIns.map((shift) => shift.guard_name || shift.guard_username || 'Unknown guard').slice(0, 3).join(', '),
        priority: 'high',
        icon: TimerReset,
        actionLabel: 'Review coverage',
        onAction: () => focusQueueSection('smart-guard-replacement'),
      })
    }
    const navigateTo = (view: string) => (onNavigate ? () => onNavigate(view) : undefined)
    const hasUrgentIncident = incidentAlerts.some((item) => item.severity === 'critical' || item.isPanic)

    if (activeIncidents > 0) {
      items.push({
        id: 'active-incidents',
        title: `${activeIncidents} active incident${activeIncidents === 1 ? '' : 's'}`,
        detail: hasUrgentIncident
          ? 'A critical or emergency incident needs review.'
          : 'Open the incident response view and confirm the next status update.',
        priority: hasUrgentIncident ? 'urgent' : 'high',
        icon: Siren,
        actionLabel: 'Review incidents',
        onAction: hasUrgentIncident ? () => focusQueueSection('command-urgent-alerts') : navigateTo('operations-map'),
      })
    }

    if (summary.guardsAbsentToday > 0) {
      items.push({
        id: 'absent-guards',
        title: `${summary.guardsAbsentToday} guard${summary.guardsAbsentToday === 1 ? '' : 's'} absent today`,
        detail: 'Confirm coverage and arrange a replacement for affected posts.',
        priority: 'urgent',
        icon: UserRoundCheck,
        actionLabel: 'Review coverage',
        onAction: navigateTo('schedule'),
      })
    }

    if (summary.overdueFirearmReturns > 0) {
      items.push({
        id: 'overdue-firearms',
        title: `${summary.overdueFirearmReturns} overdue firearm return${summary.overdueFirearmReturns === 1 ? '' : 's'}`,
        detail: 'Confirm custody status and follow up with the assigned guard.',
        priority: 'high',
        icon: ShieldAlert,
        actionLabel: 'Review allocation',
        onAction: navigateTo('allocation'),
      })
    }

    if (canReviewApprovals && summary.pendingGuardApprovals > 0) {
      items.push({
        id: 'pending-guard-approvals',
        title: `${summary.pendingGuardApprovals} guard approval${summary.pendingGuardApprovals === 1 ? '' : 's'} pending`,
        detail: 'Review registration details before granting access to the system.',
        priority: 'high',
        icon: ClipboardCheck,
        actionLabel: 'Review approvals',
        onAction: navigateTo('approvals'),
      })
    }

    if (summary.vehiclesInMaintenance > 0) {
      items.push({
        id: 'vehicles-maintenance',
        title: `${summary.vehiclesInMaintenance} vehicle${summary.vehiclesInMaintenance === 1 ? '' : 's'} in maintenance`,
        detail: 'Check fleet availability before assigning a vehicle to a mission.',
        priority: 'normal',
        icon: Wrench,
        actionLabel: 'Open fleet',
        onAction: navigateTo('armored-cars'),
      })
    }

    if (summary.expiringGuardPermits > 0) {
      items.push({
        id: 'expiring-permits',
        title: `${summary.expiringGuardPermits} firearm permit${summary.expiringGuardPermits === 1 ? '' : 's'} expiring soon`,
        detail: 'Review compliance before the permits affect future allocations.',
        priority: 'normal',
        icon: ShieldAlert,
        actionLabel: 'Review permits',
        onAction: navigateTo('permits'),
      })
    }

    const priorityOrder: Record<AttentionItem['priority'], number> = { urgent: 0, high: 1, normal: 2 }
    return items
      .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority])
      .slice(0, 6)
  }, [activeIncidents, canManageCoverage, canReviewApprovals, displayShifts, incidentAlerts, onNavigate, summary.expiringGuardPermits, summary.guardsAbsentToday, summary.overdueFirearmReturns, summary.pendingGuardApprovals, summary.vehiclesInMaintenance])

  if (isBootstrapping) {
    return (
      <DashboardLoadingState
        title="Security Operations Command Center"
        subtitle="Unified tactical view for incidents, deployments, and operational risk activity."
        heroCards={4}
        lowerSections={2}
      />
    )
  }

  return (
    <OperationalEventProvider>
      <section className="space-y-4" aria-label="Security operations command center overview">
        {sosIncident ? (
          <SosAlertDialog
            incident={sosIncident}
            onUpdateStatus={handleIncidentStatusUpdate}
            onDismiss={() => handleDismissSos(sosIncident.id)}
            onFocusMap={handleFocusMap}
          />
        ) : null}
        <section className="space-y-3" aria-label="Command action queue">
          {urgentAlerts.length > 0 && (
            <div id="command-urgent-alerts" tabIndex={-1} className="scroll-mt-4">
              <IncidentAlertFeed alerts={urgentAlerts} onUpdateStatus={handleIncidentStatusUpdate} />
            </div>
          )}
          {canManageCoverage && (
            <nav aria-label="Command follow-up shortcuts" className="flex flex-wrap items-center gap-2">
              {urgentAlerts.length > 0 && (
                <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => focusQueueSection('command-urgent-alerts')}>Urgent alerts</button>
              )}
              <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => focusQueueSection('command-post-checks')}>Post-check follow-up</button>
              <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => focusQueueSection('command-shift-relief')}>Shift relief</button>
              {canReviewApprovals && onNavigate && (
                <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => onNavigate('approvals')}>Approvals</button>
              )}
              {canViewAudit && onNavigate && (
                <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => onNavigate('audit')}>Activity history</button>
              )}
            </nav>
          )}
          <AttentionQueue
            items={attentionItems}
            isDegraded={triageDegraded}
            clearLabel="No incident or coverage alerts in this summary"
          />
          {(unavailableSources.length > 0 || refreshing || lastRefresh) && (
            <div className="flex flex-wrap items-center gap-3 rounded border border-border bg-surface-elevated p-3 text-sm text-text-secondary">
              <div role="status" aria-live="polite">
                {refreshing ? <p>Refreshing command data…</p> : (
                  <>
                    {unavailableSources.length > 0 && (
                      <p className="text-warning-text">Could not load {unavailableSources.join(', ')}.</p>
                    )}
                    {lastRefresh && (
                      <p>{unavailableSources.length > 0 ? 'Refresh finished' : 'Command data refreshed'} at {lastRefresh}.</p>
                    )}
                  </>
                )}
              </div>
              <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" disabled={refreshing} onClick={() => { void refreshCommandData() }}>
                {refreshing ? 'Refreshing…' : 'Refresh command data'}
              </button>
            </div>
          )}
          {canManageCoverage && (
            <div className="grid items-start gap-3 md:grid-cols-2">
              <div id="command-post-checks" tabIndex={-1} className="scroll-mt-4">
                <PostCheckOperations followUpOnly />
              </div>
              <div id="command-shift-relief" tabIndex={-1} className="scroll-mt-4">
                <ShiftReliefQueue onAssigned={() => { void Promise.allSettled([shiftsState.refresh(), summaryState.refresh()]) }} />
              </div>
            </div>
          )}
        </section>

        <SystemStatusBanner
          status={systemHealthState}
          guardsActive={guardCountKnown ? summary.activeGuardsOnDuty : null}
          guardsCapacity={summaryState.degradedSources.includes('approved guards') ? null : guardsCapacity}
          activeIncidents={incidentsUnavailable ? null : activeIncidents}
          firearmsCheckedOut={summaryReady && !summaryState.degradedSources.includes('active firearm allocations') ? summary.firearmsCurrentlyIssued : null}
          vehiclesDeployed={missionCountKnown ? summary.activeArmoredCarTrips : null}
        />

      <section className="animate-section-enter command-panel soc-panel-pad" aria-labelledby="command-center-title">
        <SectionHeader
          id="command-center-title"
          title="Operational status"
          subtitle="Service health and current field conditions."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={`System ${systemStatus}`} tone={systemHealthState === 'operational' ? 'success' : 'warning'} />
              <StatusBadge label={`Threat ${threatLevel}`} tone={threatLevel === 'High' ? 'danger' : threatLevel === 'Low' ? 'success' : 'warning'} />
            </div>
          }
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricStatCard
            label="System"
            value={systemStatus}
            tone="analytics"
            hint={healthKnown ? `Health checked ${serviceState.services.lastChecked}` : 'Health check unavailable'}
            history={{
              readings: serviceHistory,
              formatValue: (value) => formatRatioLabel(value, totalServices, 'services online'),
              explanation: 'Each point counts the database, API and WebSocket checks that reported online.',
            }}
            meter={healthKnown ? {
              value: onlineServices,
              max: totalServices,
              label: formatRatioLabel(onlineServices, totalServices, 'services online'),
            } : undefined}
          />
          <MetricStatCard
            label="Threat"
            value={threatLevel}
            tone={threatLevel === 'High' ? 'maintenance' : threatLevel === 'Low' ? 'guard' : 'vehicle'}
            hint={triageDegraded ? 'Some sources are unavailable' : `${formatCompactNumber(operationalAlertCount)} operational alerts`}
            history={{
              readings: alertHistory,
              formatValue: (value) => `${value} active ${value === 1 ? 'alert' : 'alerts'}`,
              explanation: 'Each point counts active operational alerts. An urgent alert, a guard absence, or at least three alerts raises the threat level to High.',
            }}
          />
          <MetricStatCard
            label="Incidents"
            value={incidentsUnavailable
              ? (incidentsState.loading ? 'Loading' : 'Unavailable')
              : formatCompactNumber(incidentsState.activeCount)}
            tone="mission"
            hint="Open or active incident threads"
            history={{
              readings: incidentHistory,
              formatValue: (value) => `${value} active ${value === 1 ? 'incident' : 'incidents'}`,
              explanation: 'Each point counts incident reports that are open or under investigation.',
            }}
            meter={!incidentsUnavailable && guardCountKnown ? {
              value: incidentsState.activeCount,
              max: Math.max(summary.activeGuardsOnDuty, 1),
              label: `${formatCompactNumber(summary.activeGuardsOnDuty)} active guards covering the field`,
            } : undefined}
          />
          <MetricStatCard
            label="Clock"
            value={clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            tone="default"
            hint="Command time"
          />
        </div>

        <div className="mt-4 border-t border-border-subtle pt-4">
          <h4 className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-text-tertiary">Quick Actions</h4>
          <QuickActionsPanel actions={quickActions} />
        </div>

        <div className="mt-4 border-t border-border-subtle pt-4" aria-labelledby="field-summary-title">
          <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h3 id="field-summary-title" className="text-[11px] font-bold uppercase tracking-[0.16em] text-text-tertiary">Field summary</h3>
          </div>
          <OperationalSummaryStrip
            metrics={[
              { label: 'Active Guards', value: guardCountKnown ? summary.activeGuardsOnDuty : 'Unavailable', tone: guardCountKnown ? 'success' : 'neutral', hint: staleNote },
              { label: 'Active Missions', value: missionCountKnown ? summary.activeArmoredCarTrips : 'Unavailable', tone: missionCountKnown ? 'info' : 'neutral', hint: staleNote },
              { label: 'Alert Count', value: triageDegraded ? 'Incomplete' : operationalAlertCount, tone: triageDegraded || operationalAlertCount > 0 ? 'warning' : 'neutral', hint: staleNote },
            ]}
          />
        </div>
      </section>

      <SectionPanel
        title="Today's Operations"
        subtitle="Shift execution, deployment coverage, and staffing follow-up for the current day"
        icon={<TimerReset className="h-4 w-4" aria-hidden="true" />}
      >
        <GuardDeploymentOverview shifts={displayShifts} />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <TodaysShiftOperations
            shifts={displayShifts}
            loading={shiftsState.loading}
            error={shiftsState.error}
            lastUpdated={shiftsState.lastUpdated || staleNote}
            onAttendanceReviewed={can(user?.role, 'manage_schedules')
              ? () => { void Promise.allSettled([shiftsState.refresh(), summaryState.refresh()]) }
              : undefined}
          />
          <GuardAbsencePredictionPanel
            predictions={displayGuardPredictions}
            loading={guardAbsencePredictionState.loading}
            error={guardAbsencePredictionState.error}
            lastUpdated={guardAbsencePredictionState.lastUpdated || staleNote}
          />
          <ReplacementSuggestionPanel
            shifts={displayShifts}
            loading={shiftsState.loading}
            error={shiftsState.error}
            canAssign={can(user?.role, 'manage_schedules')}
            onAssigned={async () => { await Promise.allSettled([shiftsState.refresh(), summaryState.refresh()]) }}
          />
        </div>
      </SectionPanel>

      <SectionPanel
        title="Detailed Monitoring"
        subtitle="Incident history, severity breakdown, and risk alerts."
        icon={<Siren className="h-4 w-4" aria-hidden="true" />}
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <LiveOperationsFeed
            items={visibleLiveOperationsItems}
            onDismiss={handleDismissFeedItem}
            onUpdateIncidentStatus={handleIncidentStatusUpdate}
          />
          <IncidentAlertFeed
            alerts={chronologicalIncidentAlerts}
            onUpdateStatus={handleIncidentStatusUpdate}
            loading={incidentsState.loading}
            error={incidentsState.error}
          />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <IncidentSeverityMonitoringPanel
            incidents={displayIncidents}
            loading={incidentsState.loading}
            error={incidentsState.error}
            lastUpdated={incidentsState.lastUpdated || staleNote}
          />
          <div>
            <PredictiveAlertsPanel
              alerts={predictiveAlertsState.alerts}
              loading={predictiveAlertsState.loading}
              error={predictiveAlertsState.error}
              lastUpdated={predictiveAlertsState.lastUpdated || staleNote}
              title="Operational Risk Alerts"
            />
          </div>
        </div>
      </SectionPanel>

      <SectionPanel
        title="Asset Monitoring"
        subtitle="Maintenance outlook and firearm readiness across active operations"
        icon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
        collapsible
      >
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <VehicleMaintenancePredictionPanel
            predictions={displayVehiclePredictions}
            loading={vehicleMaintenancePredictionState.loading}
            error={vehicleMaintenancePredictionState.error}
            lastUpdated={vehicleMaintenancePredictionState.lastUpdated || staleNote}
          />
          <FirearmsStatusPanel
            firearms={assetsState.firearms}
            loading={assetsState.loading}
            error={assetsState.error}
            lastUpdated={assetsState.lastUpdated || staleNote}
          />
        </div>
      </SectionPanel>

      </section>
    </OperationalEventProvider>
  )
}

export default CommandCenterDashboard
