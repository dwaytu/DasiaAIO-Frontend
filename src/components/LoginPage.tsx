import { useEffect, useRef, useState, FC, FormEvent, ChangeEvent } from 'react'
import SentinelLogo from './SentinelLogo'
import type { User } from '../context/AuthContext'
import { API_BASE_URL } from '../config'
import { parseResponseBody, storeAuthSession } from '../utils/api'

interface LoginPageProps {
  onLogin: (user: User) => void
}

function isStrongPassword(password: string): boolean {
  if (password.length < 12) return false
  if (!/[a-z]/.test(password)) return false
  if (!/[A-Z]/.test(password)) return false
  if (!/\d/.test(password)) return false
  return /[^A-Za-z0-9]/.test(password)
}

const LoginPage: FC<LoginPageProps> = ({ onLogin }) => {
  const [identifier, setIdentifier] = useState<string>('')
  const [password, setPassword] = useState<string>('')
  const [error, setError] = useState<string>('')
  const [notice, setNotice] = useState('')
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [requiresVerification, setRequiresVerification] = useState<boolean>(false)
  const [verificationCode, setVerificationCode] = useState<string>('')
  const [verificationEmail, setVerificationEmail] = useState<string>('')
  const [forgotPasswordMode, setForgotPasswordMode] = useState<'email' | 'code' | 'newPassword' | null>(null)
  const [resetEmail, setResetEmail] = useState<string>('')
  const [resetCode, setResetCode] = useState<string>('')
  const [newPassword, setNewPassword] = useState<string>('')
  const [confirmPassword, setConfirmPassword] = useState<string>('')
  const [showPassword, setShowPassword] = useState(false)
  const [capsLockOn, setCapsLockOn] = useState(false)
  const stage = forgotPasswordMode ?? (requiresVerification ? 'verify' : 'login')
  const previousStage = useRef(stage)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (previousStage.current !== stage) titleRef.current?.focus()
    previousStage.current = stage
  }, [stage])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setNotice('')
    setIsLoading(true)

    try {
      if (requiresVerification) {
        if (!verificationCode) {
          setError('Please enter the verification code')
          setIsLoading(false)
          return
        }

        const response = await fetch(`${API_BASE_URL}/api/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: verificationEmail, code: verificationCode })
        })

        const data = await parseResponseBody(response)

        if (!response.ok) {
          setError(data.error || 'Verification failed')
          setIsLoading(false)
          return
        }

        setNotice('Email verified. You can now log in.')
        setRequiresVerification(false)
        setVerificationCode('')
        setVerificationEmail('')
        setIsLoading(false)
        return
      }

      if (!identifier || !password) {
        setError('Email, username, phone number, and password are required')
        setIsLoading(false)
        return
      }

      const response = await fetch(`${API_BASE_URL}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password })
      })

      const data = await parseResponseBody(response)

      if (!response.ok) {
        if (data.requiresVerification) {
          setRequiresVerification(true)
          setShowPassword(false)
          setVerificationEmail(identifier)
          setPassword('')
          setIsLoading(false)
          return
        }
        setError(data.error || 'Login failed')
        setIsLoading(false)
        return
      }

      setIsLoading(false)
      const user: User = {
        ...data.user,
        role: data.user.role as 'superadmin' | 'admin' | 'supervisor' | 'guard' | 'user'
      }
      if (data.token) {
        storeAuthSession(data.token, data.refreshToken)
      }
      onLogin(user)
    } catch (err) {
      setError('Error: ' + (err instanceof Error ? err.message : String(err)))
      setIsLoading(false)
    }
  }

  const handleForgotPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setNotice('')
    setIsLoading(true)

    try {
      if (forgotPasswordMode === 'email') {
        if (!resetEmail) {
          setError('Email is required')
          setIsLoading(false)
          return
        }

        const response = await fetch(`${API_BASE_URL}/api/forgot-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: resetEmail })
        })

        const data = await parseResponseBody(response)

        if (!response.ok) {
          setError(data.error || 'Failed to send reset code')
          setIsLoading(false)
          return
        }

        setNotice('Reset code sent to your email.')
        setForgotPasswordMode('code')
        setIsLoading(false)
        return
      } else if (forgotPasswordMode === 'code') {
        if (!resetCode) {
          setError('Reset code is required')
          setIsLoading(false)
          return
        }

        const response = await fetch(`${API_BASE_URL}/api/verify-reset-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: resetEmail, code: resetCode })
        })

        const data = await parseResponseBody(response)

        if (!response.ok) {
          setError(data.error || 'Invalid or expired code')
          setIsLoading(false)
          return
        }

        setNotice('Reset code verified.')
        setForgotPasswordMode('newPassword')
        setIsLoading(false)
        return
      } else if (forgotPasswordMode === 'newPassword') {
        if (!newPassword || !confirmPassword) {
          setError('Both password fields are required')
          setIsLoading(false)
          return
        }

        if (!isStrongPassword(newPassword)) {
          setError('Password must be at least 12 characters and include uppercase, lowercase, number, and special character')
          setIsLoading(false)
          return
        }

        if (newPassword !== confirmPassword) {
          setError('Passwords do not match')
          setIsLoading(false)
          return
        }

        const response = await fetch(`${API_BASE_URL}/api/reset-password`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: resetEmail, code: resetCode, new_password: newPassword })
        })

        const data = await parseResponseBody(response)

        if (!response.ok) {
          setError(data.error || 'Failed to reset password')
          setIsLoading(false)
          return
        }

        setNotice('Password updated. Log in with your new password.')
        setForgotPasswordMode(null)
        setResetEmail('')
        setResetCode('')
        setNewPassword('')
        setConfirmPassword('')
        setIsLoading(false)
        return
      }
    } catch (err) {
      setError('Error: ' + (err instanceof Error ? err.message : String(err)))
      setIsLoading(false)
    }
  }

  const handleCancelForgotPassword = () => {
    setForgotPasswordMode(null)
    setResetEmail('')
    setResetCode('')
    setNewPassword('')
    setConfirmPassword('')
    setError('')
    setNotice('')
  }

  const inputClass = 'soc-form-control min-h-12 w-full text-base'
  const labelClass = 'soc-form-label mb-2'
  const formMessage = error ? <p role="alert" className="soc-auth-alert-error rounded border p-3 text-sm">{error}</p>
    : notice ? <p role="status" className="soc-auth-alert-success rounded border p-3 text-sm">{notice}</p> : null

  const renderForm = () => {
    // Show forgot password form if in forgot password mode
    if (forgotPasswordMode !== null) {
      return (
        <form onSubmit={handleForgotPassword} className="space-y-4">
          {forgotPasswordMode === 'email' && (
            <>
              <div>
                <label htmlFor="reset-email" className={labelClass}>Email Address</label>
                <input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  value={resetEmail}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setResetEmail(e.target.value)}
                  placeholder="Enter your email"
                  disabled={isLoading}
                  className={inputClass}
                />
              </div>

              {formMessage}

              <button type="submit" disabled={isLoading} className="soc-btn-primary w-full font-bold py-3 rounded transition-all disabled:opacity-50">
                {isLoading ? 'Sending...' : 'Send Reset Code'}
              </button>
            </>
          )}

          {forgotPasswordMode === 'code' && (
            <>
              <div>
                <label htmlFor="reset-code" className={labelClass}>Reset Code</label>
                <input
                  id="reset-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={resetCode}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setResetCode(e.target.value.slice(0, 8))}
                  placeholder="00000000"
                  disabled={isLoading}
                  maxLength={8}
                  className={`${inputClass} text-center text-2xl tracking-widest`}
                />
              </div>
              {formMessage}

              <button type="submit" disabled={isLoading} className="soc-btn-primary w-full font-bold py-3 rounded transition-all disabled:opacity-50">
                {isLoading ? 'Verifying...' : 'Verify Code'}
              </button>
            </>
          )}

          {forgotPasswordMode === 'newPassword' && (
            <>
              <div>
                <label htmlFor="new-password" className={labelClass}>New Password</label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  aria-describedby="reset-password-rules"
                  value={newPassword}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  disabled={isLoading}
                  className={inputClass}
                />
              </div>
              <p id="reset-password-rules" className="text-xs text-text-secondary">Use at least 12 characters, with uppercase and lowercase letters, a number, and a symbol.</p>

              <div>
                <label htmlFor="confirm-password" className={labelClass}>Confirm Password</label>
                <input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm password"
                  disabled={isLoading}
                  className={inputClass}
                />
              </div>

              {formMessage}

              <button type="submit" disabled={isLoading} className="soc-btn-primary w-full font-bold py-3 rounded transition-all disabled:opacity-50">
                {isLoading ? 'Resetting...' : 'Reset Password'}
              </button>
            </>
          )}

          <div className="text-center">
            <button
              type="button"
              className="soc-btn-secondary"
              onClick={handleCancelForgotPassword}
              disabled={isLoading}
            >
              Back to Login
            </button>
          </div>
        </form>
      )
    }

    return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {requiresVerification ? (
        <>
          <div>
            <label htmlFor="code" className={labelClass}>Confirmation Code</label>
            <input
              id="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={verificationCode}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setVerificationCode(e.target.value.slice(0, 6))}
              placeholder="000000"
              disabled={isLoading}
              maxLength={6}
              className={`${inputClass} text-center text-2xl tracking-widest`}
            />
          </div>

          {formMessage}

          <button type="submit" disabled={isLoading} className="soc-btn-primary w-full font-bold py-3 rounded transition-all disabled:opacity-50">
            {isLoading ? 'Verifying...' : 'Verify'}
          </button>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="soc-btn-secondary flex-1 px-3 py-2 font-semibold rounded transition-colors disabled:opacity-40 text-sm"
              onClick={async () => {
                setIsLoading(true)
                setError('')
                setNotice('')
                try {
                  const response = await fetch(`${API_BASE_URL}/api/resend-code`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: verificationEmail })
                  })
                  const data = await parseResponseBody(response)
                  if (!response.ok) {
                    setError(data.error || data.message || 'Failed to resend code')
                  } else {
                    setNotice(data.message || 'Confirmation code resent.')
                  }
                } catch (err) {
                  setError('Error: ' + (err instanceof Error ? err.message : String(err)))
                } finally {
                  setIsLoading(false)
                }
              }}
              disabled={isLoading}
            >
              Resend Code
            </button>
            <button
              type="button"
              className="soc-btn-secondary flex-1 px-3 py-2 font-semibold rounded transition-colors disabled:opacity-40 text-sm"
              onClick={() => {
                setRequiresVerification(false)
                setVerificationCode('')
                setVerificationEmail('')
                setError('')
                setNotice('')
                setIdentifier('')
              }}
              disabled={isLoading}
            >
              Back to Login
            </button>
          </div>
        </>
      ) : (
        <>
          <div>
            <label htmlFor="identifier" className={labelClass}>Email, Username, or Phone Number</label>
            <input id="identifier" type="text" autoComplete="username" autoCapitalize="none" value={identifier} onChange={(e: ChangeEvent<HTMLInputElement>) => setIdentifier(e.target.value)} disabled={isLoading} className={inputClass} />
          </div>

          <div>
            <label htmlFor="password" className={labelClass}>Password</label>
            <div className="relative">
              <input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e: ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} onKeyUp={(event) => setCapsLockOn(event.getModifierState('CapsLock'))} onKeyDown={(event) => setCapsLockOn(event.getModifierState('CapsLock'))} onBlur={() => setCapsLockOn(false)} disabled={isLoading} className={`${inputClass} pr-28`} />
              <button type="button" disabled={isLoading} onClick={() => setShowPassword((visible) => !visible)} className="soc-link-button absolute right-1 top-1/2 min-h-11 -translate-y-1/2 px-2 text-xs font-semibold" aria-pressed={showPassword}>{showPassword ? 'Hide password' : 'Show password'}</button>
            </div>
            {capsLockOn ? <p className="mt-2 text-xs font-medium text-warning-text" role="status">Caps Lock is on.</p> : null}
          </div>

          {formMessage}

          <button type="submit" disabled={isLoading} className="soc-btn-primary w-full min-h-11 py-3 font-bold uppercase tracking-wide rounded disabled:opacity-50">
            {isLoading ? 'Processing...' : 'Login'}
          </button>

          <div className="flex flex-col items-start gap-2 border-t border-border-subtle pt-2">
            <button
              type="button"
              className="soc-link-button min-h-11 text-sm"
              onClick={() => {
                setForgotPasswordMode('email')
                setError('')
                setNotice('')
                setIdentifier('')
                setPassword('')
                setShowPassword(false)
              }}
              disabled={isLoading}
            >
              Forgot your password?
            </button>
            <p className="text-sm text-text-secondary">Need access? Contact your administrator.</p>
          </div>
        </>
      )}
    </form>
  )
}

  const stageCopy = {
    login: { title: 'Sign in to SENTINEL', description: '' },
    verify: { title: 'Verify your email', description: `Enter the 6-digit confirmation code sent to ${verificationEmail}.` },
    email: { title: 'Reset your password', description: 'Enter the email address on your account.' },
    code: { title: 'Verify your reset code', description: 'Enter the 8-digit code from your email.' },
    newPassword: { title: 'Set a new password', description: '' },
  }[stage]

  return (
    <>
      <a href="#auth-main" className="skip-link">Skip to main content</a>
      <div className="login-backdrop min-h-svh bg-background">
        <div className="mx-auto grid min-h-svh max-w-5xl items-center justify-items-center gap-8 px-3 py-6 sm:px-6 sm:py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-16">
          <main id="auth-main" tabIndex={-1} className="w-full max-w-lg">
            <section className="login-panel w-full p-4 sm:p-7" aria-labelledby="auth-title">
              <div className="mb-4 flex">
                <SentinelLogo size={48} variant="FullLogo" />
              </div>
              <div className="mb-5">
                <h1 id="auth-title" ref={titleRef} tabIndex={-1} className="soc-page-title text-balance text-text-primary">{stageCopy.title}</h1>
                {stageCopy.description && <p className="mt-2 wrap-anywhere text-sm text-text-secondary">{stageCopy.description}</p>}
              </div>
              {renderForm()}
            </section>
          </main>
          <aside className="hidden w-full border-l border-border-elevated pl-8 lg:block" aria-label="Organization">
            <p className="soc-kicker">Security operations</p>
            <p className="mt-3 text-3xl font-semibold leading-tight text-text-primary">Davao Security &amp; Investigation Agency</p>
            <p className="mt-3 max-w-xs text-sm text-text-secondary">Guard duty, incident response, and mission coordination.</p>
          </aside>
        </div>
      </div>
    </>
  )
}

export default LoginPage
