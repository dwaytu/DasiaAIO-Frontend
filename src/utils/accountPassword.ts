export const ACCOUNT_PASSWORD_RULES = 'Use at least 12 characters with uppercase, lowercase, a number, and a symbol.'

export function accountPasswordError(password: string): string | undefined {
  if (!password) return 'Password is required.'
  if (password.length < 12) return 'Use at least 12 characters.'
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return 'Include uppercase and lowercase letters, a number, and a symbol.'
  }
}
