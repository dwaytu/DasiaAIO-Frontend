import { useState, useEffect, FC } from 'react'
import { API_BASE_URL } from '../config'
import { logError } from '../utils/logger'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import SentinelModal from './shared/SentinelModal'
import {
  manilaScheduleToUtc,
  toManilaDateInputValue,
  toManilaTimeInputValue,
} from '../utils/scheduleDateTime'

interface Shift {
  id: string
  guard_id: string
  guard_name?: string
  guard_username: string
  client_site: string
  start_time: string
  end_time: string
  status: string
}

interface ApprovedGuard {
  id: string
  username: string
  full_name?: string
}

interface ClientSiteOption {
  id: string
  name: string
  isActive?: boolean
}

interface EditScheduleModalProps {
  shift: Shift | null
  onClose: () => void
  onSave: () => Promise<void>
  onDelete: () => Promise<void>
}

const EditScheduleModal: FC<EditScheduleModalProps> = ({ shift, onClose, onSave, onDelete }) => {
  const [guards, setGuards] = useState<ApprovedGuard[]>([])
  const [guardsLoading, setGuardsLoading] = useState(true)
  const [guardsError, setGuardsError] = useState(false)
  const [guardLoadAttempt, setGuardLoadAttempt] = useState(0)
  const [clientSites, setClientSites] = useState<ClientSiteOption[]>([])
  const [formData, setFormData] = useState({
    guardId: shift?.guard_id || '',
    clientSite: shift?.client_site || '',
    date: shift?.start_time ? toManilaDateInputValue(shift.start_time) : '',
    startTime: shift?.start_time ? toManilaTimeInputValue(shift.start_time) : '',
    endTime: shift?.end_time ? toManilaTimeInputValue(shift.end_time) : '',
  })
  const [loading, setLoading] = useState(false)
  const [clientSitesLoading, setClientSitesLoading] = useState(false)
  const [clientSitesError, setClientSitesError] = useState(false)
  const [siteLoadAttempt, setSiteLoadAttempt] = useState(0)
  const [error, setError] = useState('')
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    if (!shift) return
    setFormData({
      guardId: shift.guard_id,
      clientSite: shift.client_site,
      date: toManilaDateInputValue(shift.start_time),
      startTime: toManilaTimeInputValue(shift.start_time),
      endTime: toManilaTimeInputValue(shift.end_time),
    })
    setError('')
    setShowDeleteConfirm(false)
  }, [shift])

  useEffect(() => {
    const controller = new AbortController()
    void fetchClientSites(controller.signal)
    return () => controller.abort()
  }, [siteLoadAttempt])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setGuardsError(false)
    setGuardsLoading(true)

    void fetchJsonOrThrow<ApprovedGuard[]>(`${API_BASE_URL}/api/guards`, {
      headers: getAuthHeaders(),
      signal,
    }, 'Could not load approved guards')
      .then((data) => {
        if (!Array.isArray(data)) throw new Error('Invalid approved guard roster')
        if (!signal.aborted) setGuards(data)
      })
      .catch((err) => {
        if (signal.aborted) return
        logError('Error fetching approved guards:', err)
        setGuardsError(true)
      })
      .finally(() => {
        if (!signal.aborted) setGuardsLoading(false)
      })

    return () => controller.abort()
  }, [guardLoadAttempt])

  const fetchClientSites = async (signal: AbortSignal) => {
    try {
      setClientSitesLoading(true)
      setClientSitesError(false)
      const response = await fetch(`${API_BASE_URL}/api/tracking/client-sites`, {
        headers: getAuthHeaders(),
        signal,
      })

      if (!response.ok) throw new Error('Failed to fetch client sites')

      const data = await response.json() as { sites?: ClientSiteOption[] } | null
      if (!Array.isArray(data?.sites)) throw new Error('Invalid client sites')
      const sites = data.sites
      const activeSites = sites.filter((site) => site.isActive !== false)
      if (signal.aborted) return
      setClientSites(activeSites.length > 0 ? activeSites : sites)
    } catch (err) {
      if (signal.aborted) return
      logError('Error fetching client sites:', err)
      setClientSitesError(true)
    } finally {
      if (!signal.aborted) setClientSitesLoading(false)
    }
  }

  if (!shift) return null

  const guardIsEligible = guards.some((guard) => guard.id === formData.guardId)
  const canSave = !loading && !guardsLoading && !guardsError && guardIsEligible

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target
    setFormData(prev => ({
      ...prev,
      [name]: value
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    setLoading(true)
    setError('')

    try {
      const { startTime, endTime } = manilaScheduleToUtc(
        formData.date,
        formData.startTime,
        formData.endTime,
      )

      const response = await fetch(`${API_BASE_URL}/api/guard-replacement/shifts/${shift.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          guardId: formData.guardId,
          clientSite: formData.clientSite,
          startTime,
          endTime
        })
      })

      if (!response.ok) {
        let errorMsg = 'Failed to update shift'
        try {
          const errorData = await response.json()
          errorMsg = errorData.error || errorData.message || errorMsg
        } catch {
          // If response is not JSON, try to get text
          try {
            const text = await response.text()
            errorMsg = text || errorMsg
          } catch {
            errorMsg = `Server error: ${response.status} ${response.statusText}`
          }
        }
        throw new Error(errorMsg)
      }

      await onSave()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update shift')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async () => {
    setLoading(true)
    setDeleteError('')

    try {
      const response = await fetch(`${API_BASE_URL}/api/guard-replacement/shifts/${shift.id}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      })

      if (!response.ok) {
        let errorMsg = 'Failed to delete shift'
        try {
          const errorData = await response.json()
          errorMsg = errorData.error || errorData.message || errorMsg
        } catch {
          // If response is not JSON, try to get text
          try {
            const text = await response.text()
            errorMsg = text || errorMsg
          } catch {
            errorMsg = `Server error: ${response.status} ${response.statusText}`
          }
        }
        throw new Error(errorMsg)
      }

      await onDelete()
      onClose()
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete shift')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <SentinelModal open onClose={onClose} title="Edit Schedule" subtitle="All times are Philippine time." closeDisabled={loading}>
        {error && <p role="alert" className="soc-alert-error mb-3 p-3 text-sm">{error}</p>}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="guardId" className="mb-1 block text-sm font-semibold text-text-secondary">Guard</label>
          <select
            id="guardId"
            name="guardId"
            value={formData.guardId}
            onChange={handleChange}
            required
            disabled={guardsLoading || guardsError || guards.length === 0}
            aria-describedby="edit-schedule-guard-help"
            className="soc-form-control w-full"
          >
            <option value="">{guardsLoading ? 'Loading approved guards…' : 'Select a guard'}</option>
            {formData.guardId === shift.guard_id && !guardIsEligible && (
              <option value={shift.guard_id} disabled>
                {shift.guard_name || shift.guard_username || 'Current guard'} (current)
              </option>
            )}
            {guards.map(guard => (
              <option key={guard.id} value={guard.id}>
                {guard.full_name || guard.username} (@{guard.username})
              </option>
            ))}
          </select>
          <div id="edit-schedule-guard-help" className="mt-1 text-xs text-text-secondary">
            {guardsError ? (
              <>
                <p role="alert">Could not load approved guards.</p>
                <button
                  type="button"
                  className="soc-btn-secondary mt-2"
                  onClick={() => setGuardLoadAttempt((attempt) => attempt + 1)}
                >
                  Retry approved guards
                </button>
              </>
            ) : guardsLoading ? (
              <p role="status">Loading approved guards…</p>
            ) : guards.length === 0 ? (
              <p>No approved guards are available. Ask an administrator to check the guard roster.</p>
            ) : !guardIsEligible && formData.guardId ? (
              <p>The current guard is unavailable for scheduling. Select an approved guard to save your changes.</p>
            ) : null}
          </div>
        </div>

        <div>
          <label htmlFor="clientSite" className="mb-1 block text-sm font-semibold text-text-secondary">Client Site</label>
          <select
            id="clientSite"
            name="clientSite"
            value={formData.clientSite}
            onChange={handleChange}
            required
            className="soc-form-control w-full"
            disabled={clientSitesLoading || (clientSites.length === 0 && !formData.clientSite)}
            aria-describedby="edit-schedule-site-help"
          >
            <option value="">
              {clientSitesLoading ? 'Loading client sites...' : 'Select client site'}
            </option>
            {clientSites.map((site) => (
              <option key={site.id} value={site.name}>
                {site.name}
              </option>
            ))}
            {formData.clientSite && !clientSites.some((site) => site.name === formData.clientSite) ? (
              <option value={formData.clientSite}>
                {formData.clientSite} (current)
              </option>
            ) : null}
          </select>
          <div id="edit-schedule-site-help" className="mt-1 text-xs text-text-secondary">
            {clientSitesError ? (
              <>
                <p role="alert">Could not load client sites.</p>
                <button type="button" className="soc-btn-secondary mt-2" onClick={() => setSiteLoadAttempt((attempt) => attempt + 1)}>
                  Retry client sites
                </button>
              </>
            ) : clientSites.length === 0 && !clientSitesLoading ? (
              <p>No client sites found. Create one first in Operations Map or Resource Management.</p>
            ) : null}
          </div>
        </div>

        <div>
          <label htmlFor="date" className="mb-1 block text-sm font-semibold text-text-secondary">Date</label>
          <input
            type="date"
            id="date"
            name="date"
            value={formData.date}
            onChange={handleChange}
            required
            className="soc-form-control w-full"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="startTime" className="mb-1 block text-sm font-semibold text-text-secondary">Start Time</label>
            <input
              type="time"
              id="startTime"
              name="startTime"
              value={formData.startTime}
              onChange={handleChange}
              required
              className="soc-form-control w-full"
            />
          </div>

          <div>
            <label htmlFor="endTime" className="mb-1 block text-sm font-semibold text-text-secondary">End Time</label>
            <input
              type="time"
              id="endTime"
              name="endTime"
              value={formData.endTime}
              onChange={handleChange}
              required
              className="soc-form-control w-full"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <button
            type="submit"
            className="soc-btn-primary"
            disabled={!canSave}
          >
            {loading ? 'Saving...' : 'Save Changes'}
          </button>
          <button
            type="button"
            className="soc-btn-danger"
            onClick={() => { setDeleteError(''); setShowDeleteConfirm(true) }}
            disabled={loading}
          >
            Delete
          </button>
          <button
            type="button"
            className="soc-btn-secondary"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </button>
        </div>
      </form>
      </SentinelModal>
      {showDeleteConfirm && (
        <SentinelModal open onClose={() => setShowDeleteConfirm(false)} title="Delete shift?" size="sm" closeDisabled={loading}>
          <div className="space-y-3">
            <p className="text-sm text-text-secondary">Remove the scheduled assignment at {shift.client_site}?</p>
            {deleteError && <p role="alert" className="soc-alert-error p-3 text-sm">{deleteError}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void handleDelete()} className="soc-btn-danger" disabled={loading}>
                {loading ? 'Deleting?' : 'Yes, Delete'}
              </button>
              <button type="button" onClick={() => setShowDeleteConfirm(false)} className="soc-btn-secondary" disabled={loading}>Cancel</button>
            </div>
          </div>
        </SentinelModal>
      )}
    </>
  )
}

export default EditScheduleModal
