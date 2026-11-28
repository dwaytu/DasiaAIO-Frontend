import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow } from './api'
import type { ResolvedLocation } from './location'

export interface LocationHeartbeatReceipt {
  accepted?: boolean
  approximate?: boolean
  message?: string
  requiredAccuracyMeters?: number
  receivedAccuracyMeters?: number
  recordedAt?: string
  automaticCheckIns?: { shiftId: string; attendanceId: string }[]
}

export async function sendLocationHeartbeat(
  location: ResolvedLocation,
  user: { id: string; label: string; role: string },
  signal?: AbortSignal,
): Promise<LocationHeartbeatReceipt> {
  const accuracy = location.accuracyMeters
  if (location.source === 'ip' || accuracy === null || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 5000) {
    throw new Error('A precise device location is required. Enable Precise Location and move to an open area.')
  }

  return fetchJsonOrThrow<LocationHeartbeatReceipt>(
    `${API_BASE_URL}/api/tracking/heartbeat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal,
      body: JSON.stringify({
        entityType: user.role === 'guard' ? 'guard' : 'user',
        entityId: user.id,
        label: user.label,
        status: 'gps',
        latitude: location.latitude,
        longitude: location.longitude,
        heading: location.heading,
        speedKph: location.speedKph,
        accuracyMeters: accuracy,
      }),
    },
    'Could not reach SENTINEL to send your location. Check your connection and retry.',
  )
}

export function heartbeatRejectionMessage(receipt: LocationHeartbeatReceipt): string {
  if (Number.isFinite(receipt.requiredAccuracyMeters) && Number.isFinite(receipt.receivedAccuracyMeters)) {
    return `Location accuracy is about ${Math.round(receipt.receivedAccuracyMeters!)} m. The server requires ${Math.round(receipt.requiredAccuracyMeters!)} m or better. Move to an open area and retry.`
  }
  return receipt.message
    ? `${receipt.message}. Check Precise Location and move to an open area.`
    : 'A precise location is required. Enable Precise Location and move to an open area.'
}
