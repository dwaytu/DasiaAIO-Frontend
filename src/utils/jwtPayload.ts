interface JwtPayload {
  exp?: number
  sub?: string
  session_family?: string
  jti?: string
  credential_epoch?: number
}

// The payload is used for client-side session bookkeeping. The API verifies the token.
export function decodeJwtPayload(token: string): JwtPayload | null {
  const segment = token.split('.')[1]
  if (!segment) return null

  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
    const padding = (4 - (normalized.length % 4)) % 4
    const base64 = normalized.padEnd(normalized.length + padding, '=')
    return JSON.parse(atob(base64)) as JwtPayload
  } catch {
    return null
  }
}

export function getAuthTokenSubject(token: string): string | null {
  const subject = decodeJwtPayload(token)?.sub
  return typeof subject === 'string' && subject ? subject : null
}
