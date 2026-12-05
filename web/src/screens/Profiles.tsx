import { useEffect, useRef } from 'preact/hooks'
import type { Session } from '../api/types'
import { focusFirst, startNavigation } from '../nav/focus'
import { exitApp, setBackHandler } from '../platform'
import { t } from '../i18n'

const COLORS = [
  'linear-gradient(135deg,#8e7cff,#3fc6ff)', 'linear-gradient(135deg,#ff9f0a,#ff375f)',
  'linear-gradient(135deg,#30d158,#0a84ff)', 'linear-gradient(135deg,#bf5af2,#ff2d55)',
  'linear-gradient(135deg,#64d2ff,#5e5ce6)', 'linear-gradient(135deg,#ffd60a,#ff9f0a)',
]
export const profileColor = (i: number) => COLORS[i % COLORS.length]

/** "Chi sta guardando?" — shown at launch when more than one account is saved. */
export function Profiles({ accounts, onPick, onAdd }: { accounts: Session[]; onPick: (s: Session) => void; onAdd: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    startNavigation(() => window.__aurora!.back())
    setBackHandler(() => { exitApp(); return true })
    requestAnimationFrame(() => root.current && focusFirst(root.current))
  }, [])

  return (
    <div class="profiles" ref={root} data-nav-layer>
      <div class="login-glow" />
      <h1>{t('profiles.who')}</h1>
      <div class="profile-list" data-nav-group>
        {accounts.map((a, i) => (
          <div class="profile-item">
            <button data-nav {...(i === 0 ? { 'data-autofocus': '' } : {})} class="profile-photo" style={{ background: profileColor(i) }}
              onClick={() => onPick(a)} aria-label={a.userName}>
              {a.userName.slice(0, 1).toUpperCase()}
            </button>
            <div class="profile-label">{a.userName}</div>
            <div class="profile-server">{a.serverName || a.server.replace(/^https?:\/\//, '')}</div>
          </div>
        ))}
        <div class="profile-item">
          <button data-nav class="profile-photo add" onClick={onAdd} aria-label={t('profiles.addProfile')}>+</button>
          <div class="profile-label">{t('profiles.add')}</div>
        </div>
      </div>
    </div>
  )
}
