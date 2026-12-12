import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { OperationalEventProvider } from '../../context/OperationalEventContext'
import { ClipboardCheck, ShieldAlert, Siren, TimerReset, UserRoundCheck, Wrench } from 'lucide-react'
import SectionPanel from './SectionPanel'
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
import MetricStatCard from './ui/MetricStatCard'
import { DashboardLoadingState } from './ui/DashboardLoadingState'
import { formatCompactNumber, formatRatioLabel } from '../../utils/numberFormat'
import { useOpsSummary } from '../../hooks/useOpsSummary'
import { getOpsAlerts } from '../../hooks/useOpsAlerts'
import { useOpsAssets } from '../../hooks/useOpsAssets'
import { useWorkspaceServiceHealth } from '../../hooks/useServiceHealth'
import { useIncidents } from '../../hooks/useIncidents'
import { useMetricHistory } from '../../hooks/useMetricHistory'
import { usePredictiveAlerts } from '../../hooks/usePredictiveAlerts'
import { useGuardAbsencePrediction } from '../../hooks/useGuardAbsencePrediction'
import { useAuth } from '../../hooks/useAuth'
import { queueMapFocus, removeStoredMapFocus } from './pendingMapFocus'
import { can } from '../../utils/permissions'
import { useVehicleMaintenancePrediction } from '../../hooks/useVehicleMaintenancePrediction'
import { resolveIncidentSiteName } from '../../utils/incidentSite'
import { ROUTES } from '../../router/routes'
import { MANILA_TIME_ZONE } from '../../utils/scheduleDateTime'

interface CommandCenterDashboardProps {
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

const threatLevels = ['Low', 'Medium', 'High'] as const

const CommandCenterDashboard: FC<CommandCenterDashboardProps> = ({ onNavigate }) => {
  const { user } = useAuth()
  const summaryState = useOpsSummary()
  const shiftsState = summaryState.shiftFeed
  const assetsState = useOpsAssets()
  const serviceState = useWorkspaceServiceHealth()
  const incidentsState = useIncidents(false)
  const predictiveAlertsState = usePredictiveAlerts()
  const guardAbsencePredictionState = useGuardAbsencePrediction()
  const vehicleMaintenancePredictionState = useVehicleMaintenancePrediction()
  const activeUpdate = useRef<Promise<void> | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [threatCheckedAt, setThreatCheckedAt] = useState<number | null>(null)
  const [commandTime, setCommandTime] = useState(() => new Date())
  const [postChecksAvailable, setPostChecksAvailable] = useState(false)
  const [reliefAvailable, setReliefAvailable] = useState(false)
  const [dismissedFeedIds, setDismissedFeedIds] = useState<Set<string>>(new Set())
  const [dismissedSosIds, setDismissedSosIds] = useState<Set<string>>(new Set())

  useEffect(removeStoredMapFocus, [])

  const handleFocusMap = useCallback((latitude: number, longitude: number) => {
    if (!onNavigate) return
    if (user) queueMapFocus(user, latitude, longitude)
    onNavigate('operations-map')
  }, [onNavigate, user])

  const summary = summaryState.summary
  const alerts = useMemo(() => getOpsAlerts(summary), [summary])
  const isBootstrapping =
    summaryState.loading &&
    assetsState.loading &&
    incidentsState.loading &&
    predictiveAlertsState.loading

  const unavailableSources = [
    ...summaryState.degradedSources,
    ...(shiftsState.error && !summaryState.degradedSources.includes('shift coverage') ? ['today’s shifts'] : []),
    ...(incidentsState.error ? ['incidents'] : []),
    ...(predictiveAlertsState.error ? ['operational risk alerts'] : []),
    ...(assetsState.error ? ['asset inventory'] : []),
  ]

  const refreshCommandData = useCallback(() => {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted) return Promise.resolve()
    if (activeUpdate.current) return activeUpdate.current
    const update = Promise.allSettled([
      summaryState.refresh(),
      assetsState.refresh(signal),
      incidentsState.refresh(signal),
      predictiveAlertsState.refresh(signal),
      guardAbsencePredictionState.refresh(signal),
      vehicleMaintenancePredictionState.refresh(signal),
    ]).then(() => {
      if (!signal.aborted) setThreatCheckedAt(Date.now())
      if (activeUpdate.current === update) activeUpdate.current = null
    })
    activeUpdate.current = update
    return update
  }, [summaryState.refresh, assetsState.refresh, incidentsState.refresh, predictiveAlertsState.refresh, guardAbsencePredictionState.refresh, vehicleMaintenancePredictionState.refresh])

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    const updateWhenVisible = () => { if (!document.hidden) void refreshCommandData() }
    updateWhenVisible()
    const refresher = window.setInterval(updateWhenVisible, 15_000)
    window.addEventListener('online', updateWhenVisible)
    document.addEventListener('visibilitychange', updateWhenVisible)
    return () => {
      controller.abort()
      activeUpdate.current = null
      window.clearInterval(refresher)
      window.removeEventListener('online', updateWhenVisible)
      document.removeEventListener('visibilitychange', updateWhenVisible)
    }
  }, [refreshCommandData])

  const checkForUpdates = async () => {
    if (refreshing) return
    const signal = lifecycle.current?.signal
    setRefreshing(true)
    await Promise.allSettled([refreshCommandData(), serviceState.refresh(signal)])
    if (!signal?.aborted) setRefreshing(false)
  }

  useEffect(() => {
    const timer = window.setInterval(() => setCommandTime(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const serviceStatuses = [
    serviceState.services.database,
    serviceState.services.apiGateway,
    serviceState.services.monitoringNodes,
  ]
  const onlineServices = serviceStatuses.filter((status) => status === 'online').length
  const totalServices = serviceStatuses.length
  const serviceHistory = useMetricHistory(serviceState.services.checkedAt, onlineServices)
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
    const signal = lifecycle.current?.signal
    await incidentsState.updateStatus(incidentId, status)
    if (signal && !signal.aborted) setThreatCheckedAt(Date.now())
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

    displayIncidents.slice(0, 4).forEach((incident) => {
      items.push({
        id: `incident-${incident.id}`,
        category: incident.status === 'resolved' ? 'system' : 'mission',
        incidentStatus: incident.status,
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
  }, [assetsState.firearms, displayIncidents, displayShifts])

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
  const summaryReady = !summaryState.loading && !summaryState.degradedSources.includes('operational summary')
  const guardCountKnown = summaryReady && !summaryState.degradedSources.includes('shift coverage')
  const missionCountKnown = summaryReady && !summaryState.degradedSources.includes('active armored car trips')
  const canManageCoverage = can(user?.role, 'manage_schedules')
  const triageDegraded = !summaryReady || summaryState.degraded || incidentsUnavailable || Boolean(shiftsState.error) ||
    (canManageCoverage && (!postChecksAvailable || !reliefAvailable))
  const risksUnavailable = predictiveAlertsState.receivedAt === null || Boolean(predictiveAlertsState.error)
  const threatSourcesUnavailable = summaryState.alertsCheckedAt === null || incidentsUnavailable || risksUnavailable
  const urgentIncident = !incidentsUnavailable && urgentAlerts.some(alert => Boolean(alert.incidentId))
  const highPriorityIncident = !incidentsUnavailable && displayIncidents.some(incident =>
    incident.priority === 'high' && (incident.status === 'open' || incident.status === 'investigating'))
  const criticalRisk = !risksUnavailable && predictiveAlertsState.alerts.some(alert => alert.severity === 'critical')
  const riskWarning = !risksUnavailable && predictiveAlertsState.alerts.some(alert => alert.severity === 'warning')
  const guardsAbsent = guardCountKnown && summary.guardsAbsentToday > 0
  const highReason = urgentIncident ? 'Urgent incident' : criticalRisk ? 'Critical operational risk alert' : guardsAbsent ? 'Guard absence reported' : ''
  const mediumReason = highPriorityIncident ? 'High-priority incident' : riskWarning ? 'Operational risk warning' : summary.overdueFirearmReturns > 0 ? 'Overdue firearm return' : ''
  const threatSeverity = highReason ? 2 : threatSourcesUnavailable ? null : mediumReason ? 1 : 0
  const threatLevel = threatSeverity === null ? 'Unavailable' : threatLevels[threatSeverity]
  const threatHint = highReason || (threatSourcesUnavailable ? 'Some threat sources are unavailable' : mediumReason || 'No active threat signals')
  const threatHistory = useMetricHistory(threatCheckedAt, threatSeverity)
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
              <IncidentAlertFeed alerts={urgentAlerts} incidentActions={incidentsState.incidentActions} onUpdateStatus={handleIncidentStatusUpdate} />
            </div>
          )}
          <AttentionQueue
            items={attentionItems}
            isDegraded={triageDegraded}
            clearLabel="No incident or coverage alerts in this summary"
          />
          <nav aria-label="Command destinations" className="flex flex-wrap items-center gap-1 border-b border-border-subtle pb-2">
            <Link to={ROUTES.SCHEDULE} className="soc-btn-utility">Schedule</Link>
            <Link to={ROUTES.MISSIONS} className="soc-btn-utility">Open missions</Link>
            <Link to={ROUTES.TRIPS} className="soc-btn-utility">Open trips</Link>
            {canReviewApprovals && <Link to={ROUTES.APPROVALS} className="soc-btn-utility">Approvals</Link>}
            {can(user?.role, 'manage_requests') && <Link to={ROUTES.REQUESTS} className="soc-btn-utility">Requests</Link>}
            {canViewAudit && <Link to={ROUTES.AUDIT} className="soc-btn-utility">Activity history</Link>}
          </nav>
          {canManageCoverage && (
            <div className="grid items-start gap-3 md:grid-cols-2">
              <div id="command-post-checks" tabIndex={-1} className="scroll-mt-4">
                <PostCheckOperations followUpOnly onAvailability={setPostChecksAvailable} />
              </div>
              <div id="command-shift-relief" tabIndex={-1} className="scroll-mt-4">
                <ShiftReliefQueue onAssigned={summaryState.refreshAfterWrite} onAvailability={setReliefAvailable} />
              </div>
            </div>
          )}
        </section>

        <SystemStatusBanner
          status={systemHealthState}
          threat={threatLevel}
          guardsActive={guardCountKnown ? summary.activeGuardsOnDuty : null}
          guardsCapacity={!summaryReady || summaryState.degradedSources.includes('approved guards') ? null : guardsCapacity}
          activeIncidents={incidentsUnavailable ? null : activeIncidents}
          firearmsCheckedOut={summaryReady && !summaryState.degradedSources.includes('active firearm allocations') ? summary.firearmsCurrentlyIssued : null}
          vehiclesDeployed={missionCountKnown ? summary.activeArmoredCarTrips : null}
        />

      <details className="command-panel px-4 py-2">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-text-primary">Source status and readings</summary>
        <div className="space-y-3 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="status" className="text-sm text-text-secondary">
              <p>Manila time <time dateTime={commandTime.toISOString()}>{commandTime.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: MANILA_TIME_ZONE })}</time></p>
              {summaryState.lastUpdated && <p>Last complete summary {summaryState.lastUpdated}</p>}
              {unavailableSources.length > 0 && <p className="text-warning-text">Unavailable: {unavailableSources.join(', ')}.</p>}
            </div>
            <button type="button" className="soc-btn-secondary" disabled={refreshing} onClick={() => { void checkForUpdates() }}>
              {refreshing ? 'Checking for updates?' : 'Check for updates'}
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
            hint={threatHint}
            history={{
              readings: threatHistory,
              scale: [0, 2],
              formatValue: (value) => `Threat ${threatLevels[value]}`,
              explanation: 'Each point shows the recorded threat level from incidents, guard absences, overdue firearm returns, and operational risk alerts.',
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
          </div>
        </div>
      </details>

      <SectionPanel
        title="Today's Operations"
        subtitle="Shift execution, deployment coverage, and staffing follow-up for the current day"
        icon={<TimerReset className="h-4 w-4" aria-hidden="true" />}
      >
        <GuardDeploymentOverview shifts={displayShifts} />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <TodaysShiftOperations
            shifts={displayShifts}
            loading={summaryState.loading}
            error={shiftsState.error}
            onAttendanceReviewed={can(user?.role, 'manage_schedules')
              ? summaryState.refreshAfterWrite
              : undefined}
          />
          <GuardAbsencePredictionPanel
            predictions={displayGuardPredictions}
            loading={guardAbsencePredictionState.loading}
            error={guardAbsencePredictionState.error}
          />
          <ReplacementSuggestionPanel
            shifts={displayShifts}
            loading={summaryState.loading}
            error={shiftsState.error}
            canAssign={can(user?.role, 'manage_schedules')}
            onAssigned={summaryState.refreshAfterWrite}
          />
        </div>
      </SectionPanel>

      <SectionPanel
        title="Detailed Monitoring"
        icon={<Siren className="h-4 w-4" aria-hidden="true" />}
        collapsible
        defaultCollapsed
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <LiveOperationsFeed
            items={visibleLiveOperationsItems}
            onDismiss={handleDismissFeedItem}
            incidentActions={incidentsState.incidentActions}
            onUpdateIncidentStatus={handleIncidentStatusUpdate}
          />
          <IncidentAlertFeed
            alerts={chronologicalIncidentAlerts}
            incidentActions={incidentsState.incidentActions}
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
          />
          <div>
            <PredictiveAlertsPanel
              alerts={predictiveAlertsState.alerts}
              loading={predictiveAlertsState.loading}
              error={predictiveAlertsState.error}
            />
          </div>
        </div>
      </SectionPanel>

      <SectionPanel
        title="Asset Monitoring"
        icon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
        collapsible
        defaultCollapsed
      >
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <VehicleMaintenancePredictionPanel
            predictions={displayVehiclePredictions}
            loading={vehicleMaintenancePredictionState.loading}
            error={vehicleMaintenancePredictionState.error}
            lastUpdated={vehicleMaintenancePredictionState.lastUpdated}
            canOpenMaintenance={can(user?.role, 'manage_maintenance')}
            onRetry={() => vehicleMaintenancePredictionState.refresh(lifecycle.current?.signal)}
          />
          <FirearmsStatusPanel
            firearms={assetsState.firearms}
            loading={assetsState.loading}
            error={assetsState.error}
          />
        </div>
      </SectionPanel>

      </section>
    </OperationalEventProvider>
  )
}

export default CommandCenterDashboard
