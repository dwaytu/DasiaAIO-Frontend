import { useState, useEffect, FC } from 'react'
import { API_BASE_URL } from '../config'
import { logError } from '../utils/logger'
import { getAuthHeaders } from '../utils/api'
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

interface User {
  id: string
  username: string
  full_name?: string
  role: string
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
  const [guards, setGuards] = useState<User[]>([])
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
    void fetchGuards(controller.signal)
    void fetchClientSites(controller.signal)
    return () => controller.abort()
  }, [])

  const fetchGuards = async (signal: AbortSignal) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/users`, {
        headers: getAuthHeaders(),
        signal
      })

      if (!response.ok) throw new Error('Failed to fetch guards')

      const data = await response.json()
      if (signal.aborted) return
      setGuards(data.users.filter((u: User) => u.role === 'guard' || u.role === 'user'))
    } catch (err) {
      if (!signal.aborted) logError('Error fetching guards:', err)
    }
  }

  const fetchClientSites = async (signal: AbortSignal) => {
    try {
      setClientSitesLoading(true)
      const response = await fetch(`${API_BASE_URL}/api/tracking/client-sites`, {
        headers: getAuthHeaders(),
        signal,
      })

      if (!response.ok) throw new Error('Failed to fetch client sites')

      const data = await response.json() as { sites?: ClientSiteOption[] }
      const sites = Array.isArray(data.sites) ? data.sites : []
      const activeSites = sites.filter((site) => site.isActive !== false)
      if (signal.aborted) return
      setClientSites(activeSites.length > 0 ? activeSites : sites)
    } catch (err) {
      if (signal.aborted) return
      logError('Error fetching client sites:', err)
      setClientSites([])
    } finally {
      if (!signal.aborted) setClientSitesLoading(false)
    }
  }

  if (!shift) return null

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target
    setFormData(prev => ({
      ...prev,
      [name]: value
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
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
            className="soc-form-control w-full"
          >
            <option value="">Select a guard</option>
            {guards.map(guard => (
              <option key={guard.id} value={guard.id}>
                {guard.full_name || guard.username} (@{guard.username})
              </option>
            ))}
          </select>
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
          {clientSites.length === 0 && !clientSitesLoading ? (
            <p className="mt-1 text-xs text-text-tertiary">
              No client sites found. Create one first in Operations Map or Resource Management.
            </p>
          ) : null}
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
            disabled={loading}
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
