import { useEffect, useRef, useState } from 'preact/hooks'
import {
  login, normalizeServer, publicInfo, quickConnectEnabled, quickConnectInitiate, quickConnectLogin, quickConnectPoll,
} from '../api/jellyfin'
import type { Session } from '../api/types'
import { focusEl, focusFirst, startNavigation } from '../nav/focus'
import { exitApp, native, onNative, setBackHandler } from '../platform'
import { t } from '../i18n'

type Step = 'server' | 'method' | 'password' | 'quick'

export function Login({ onLogin, onCancel }: { onLogin: (s: Session) => void; onCancel?: () => void }) {
  const [step, setStep] = useState<Step>('server')
  const [server, setServer] = useState(localStorage.getItem('aurora.lastServer') || import.meta.env.VITE_DEFAULT_SERVER || '')
  const [serverName, setServerName] = useState('')
  const [found, setFound] = useState<{ Address: string; Name: string }[]>([])
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [qcEnabled, setQcEnabled] = useState(false)
  const [code, setCode] = useState('')
  const pollRef = useRef<number | undefined>(undefined)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    startNavigation(() => window.__aurora!.back())
    if (native) {
      const off = onNative('servers', (list) => Array.isArray(list) && setFound(list))
      native.discover()
      return off
    }
  }, [])

  useEffect(() => {
    setBackHandler(() => {
      if (step === 'server') { if (onCancel) onCancel(); else exitApp(); return true }
      clearInterval(pollRef.current)
      setError('')
      setStep(step === 'method' ? 'server' : 'method')
      return true
    })
    requestAnimationFrame(() => root.current && focusFirst(root.current))
  }, [step])

  useEffect(() => () => clearInterval(pollRef.current), [])

  // A server found on the network is the obvious choice: focus it.
  useEffect(() => {
    if (step === 'server' && found.length && root.current)
      requestAnimationFrame(() => focusEl(root.current!.querySelector('.login-found [data-nav]') as HTMLElement, { instant: true }))
  }, [found])

  async function connect(address = server) {
    setBusy(true); setError('')
    try {
      const url = normalizeServer(address)
      const info = await publicInfo(url)
      setServer(url)
      setServerName(info.ServerName)
      localStorage.setItem('aurora.lastServer', url)
      setQcEnabled(await quickConnectEnabled(url))
      setStep('method')
    } catch {
      setError(t('login.unreachable'))
    } finally { setBusy(false) }
  }

  async function doLogin() {
    setBusy(true); setError('')
    try {
      const s = await login(server, user.trim(), pass)
      onLogin({ ...s, serverName })
    } catch (e: any) {
      setError(e && e.status === 401 ? t('login.wrong') : t('login.failed'))
    } finally { setBusy(false) }
  }

  async function startQuick() {
    setError('')
    try {
      const r = await quickConnectInitiate(server)
      setCode(r.Code)
      setStep('quick')
      clearInterval(pollRef.current)
      pollRef.current = window.setInterval(async () => {
        try {
          if (await quickConnectPoll(server, r.Secret)) {
            clearInterval(pollRef.current)
            const s = await quickConnectLogin(server, r.Secret)
            onLogin({ ...s, serverName })
          }
        } catch { /* keep polling */ }
      }, 3000)
    } catch { setError(t('login.quickUnavailable')) }
  }

  return (
    <div class="login" ref={root} data-nav-layer>
      <div class="login-glow" />
      <div class="login-card">
        <div class="brand">Aurora</div>

        {step === 'server' && (
          <>
            <h1>{t('login.connect')}</h1>
            {found.length > 0 && (
              <div class="login-found">
                {found.map((f) => (
                  <button data-nav class="pill-btn wide" onClick={() => connect(f.Address)}>
                    {f.Name}<span class="dim found-addr">{f.Address.replace(/^https?:\/\//, '')}</span>
                  </button>
                ))}
              </div>
            )}
            <label class="field-label">{t('login.address')}</label>
            <input data-nav data-autofocus class="field" value={server} placeholder="192.168.1.10:8096"
              onInput={(e) => setServer((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === 'Enter') connect() }} />
            <button data-nav class="pill-btn primary wide" disabled={busy} onClick={() => connect()}>
              {busy ? t('login.connecting') : t('login.continue')}
            </button>
          </>
        )}

        {step === 'method' && (
          <>
            <h1>{serverName || 'Jellyfin'}</h1>
            <p class="dim">{t('login.how')}</p>
            {qcEnabled && (
              <button data-nav data-autofocus class="pill-btn primary wide" onClick={startQuick}>
                {t('login.withQuick')}
              </button>
            )}
            <button data-nav {...(!qcEnabled ? { 'data-autofocus': '' } : {})} class={'pill-btn wide' + (qcEnabled ? '' : ' primary')}
              onClick={() => setStep('password')}>
              {t('login.withPassword')}
            </button>
          </>
        )}

        {step === 'password' && (
          <>
            <h1>{t('login.signIn')}</h1>
            <label class="field-label">{t('login.user')}</label>
            <input data-nav data-autofocus class="field" value={user} autocomplete="username"
              onInput={(e) => setUser((e.target as HTMLInputElement).value)} />
            <label class="field-label">{t('login.password')}</label>
            <input data-nav class="field" type="password" value={pass} autocomplete="current-password"
              onInput={(e) => setPass((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => { if (e.key === 'Enter') doLogin() }} />
            <button data-nav class="pill-btn primary wide" disabled={busy || !user} onClick={doLogin}>
              {busy ? t('login.signingIn') : t('login.signIn')}
            </button>
          </>
        )}

        {step === 'quick' && (
          <>
            <h1>Quick Connect</h1>
            <p class="dim">{t('login.quickHelp')}</p>
            <div class="qc-code">{code}</div>
            <p class="dim small">{t('login.quickWaiting')}</p>
            <button data-nav data-autofocus class="pill-btn wide" onClick={() => { clearInterval(pollRef.current); setStep('method') }}>
              {t('app.cancel')}
            </button>
          </>
        )}

        {error && <p class="error">{error}</p>}
      </div>
    </div>
  )
}
