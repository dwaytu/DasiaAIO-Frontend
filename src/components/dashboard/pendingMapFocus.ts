import type { User } from '../../context/AuthContext'

type MapCenter = [latitude: number, longitude: number]

// The AuthProvider retains this user object across route changes and replaces it on sign-in.
const pendingByUser = new WeakMap<User, MapCenter>()

export function queueMapFocus(user: User, latitude: number, longitude: number): void {
  pendingByUser.set(user, [latitude, longitude])
}

export function consumeMapFocus(user: User): MapCenter | undefined {
  const center = pendingByUser.get(user)
  pendingByUser.delete(user)
  return center
}

export function removeStoredMapFocus(): void {
  try {
    // Delete coordinates left behind by previous versions.
    window.sessionStorage.removeItem('sentinel:pending-map-focus')
  } catch {
    // Privacy settings can make session storage unavailable.
  }
}
