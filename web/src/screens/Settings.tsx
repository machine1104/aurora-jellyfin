import { APP_VERSION } from '../api/jellyfin'
import { TopBar } from '../components/TopBar'
import { isAndroid, isHandheld, isWebOS } from '../platform'
import { canDownload } from '../offline'
import { useApp } from '../store'
import { LANGUAGES, locale, t } from '../i18n'

const BITRATES = [
  { v: 0, label: '' },   // "automatic": the text comes from the language file
  { v: 60_000_000, label: '60 Mbps' },
  { v: 20_000_000, label: '20 Mbps' },
  { v: 8_000_000, label: '8 Mbps' },
  { v: 3_000_000, label: '3 Mbps' },
]

/** Subtitle delay steps (ms), in the order OK cycles through them. */
const SUB_DELAYS = [0, 100, 200, 300, 400, 500, 750, 1000, 1500, 2000, -500, -250]

export function SettingsScreen() {
  const { session, settings, setSettings, choose, logout, switchProfile, addProfile, accountCount } = useApp()
  const bi = Math.max(0, BITRATES.findIndex((b) => b.v === settings.maxBitrate))
  const li = Math.max(0, LANGUAGES.findIndex((l) => l.code === settings.language))
  const di = Math.max(0, SUB_DELAYS.indexOf(settings.subtitleDelayMs))
  const delayLabel = (ms: number) => {
    const s = (Math.abs(ms) / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 2 })
    return ms === 0 ? t('settings.subDelayNone') : t(ms > 0 ? 'settings.subDelayLater' : 'settings.subDelayEarlier', { s })
  }
  const yesNo = (on: boolean) => (on ? t('app.yes') : t('app.no'))

  return (
    <div class="page settings">
      <div class="backdrop plain" />
      <div class="scroller" data-scroll="y" data-scroll-offset="16">
        <div data-row data-row-top><TopBar /></div>
        <div class="settings-body">
          <div class="profile">
            <div class="avatar big">{session.userName.slice(0, 1).toUpperCase()}</div>
            <div>
              <div class="profile-name">{session.userName}</div>
              <div class="dim">{session.serverName || 'Jellyfin'} · {session.server.replace(/^https?:\/\//, '')}</div>
            </div>
          </div>

          <div class="settings-list" data-nav-group>
            <button data-nav class="setting" data-row
              onClick={() => choose({ title: t('settings.language'), options: LANGUAGES.map((l) => l.name), selected: li,
                onPick: (i) => setSettings({ ...settings, language: LANGUAGES[i].code }) })}>
              <span>{t('settings.language')}</span><span class="value">{LANGUAGES[li].name}</span>
            </button>
            <button data-nav class="setting" data-row
              onClick={() => choose({ title: t('settings.quality'), options: BITRATES.map((b) => b.label || t('settings.qualityAuto')), selected: bi,
                onPick: (i) => setSettings({ ...settings, maxBitrate: BITRATES[i].v }) })}>
              <span>{t('settings.quality')}</span><span class="value">{BITRATES[bi].label || t('settings.qualityAuto')}</span>
            </button>
            <button data-nav class="setting" data-row
              onClick={() => setSettings({ ...settings, subtitlesByDefault: !settings.subtitlesByDefault })}>
              <span>{t('settings.autoSubs')}</span><span class="value">{settings.subtitlesByDefault ? t('app.yes') : t('settings.autoSubsOnlyDefault')}</span>
            </button>
            {!isAndroid ? (
              <button data-nav class="setting" data-row
                onClick={() => setSettings({ ...settings, subtitleDelayMs: SUB_DELAYS[(di + 1) % SUB_DELAYS.length] })}>
                <span>{t('settings.subDelay')}</span><span class="value">{delayLabel(settings.subtitleDelayMs)}</span>
              </button>
            ) : null}
            <button data-nav class="setting" data-row
              onClick={() => setSettings({ ...settings, autoplayNext: !settings.autoplayNext })}>
              <span>{t('settings.autoplay')}</span><span class="value">{yesNo(settings.autoplayNext)}</span>
            </button>
            {canDownload ? (
              <button data-nav class="setting" data-row
                onClick={() => setSettings({ ...settings, downloadWifiOnly: !settings.downloadWifiOnly })}>
                <span>{t('settings.wifiOnly')}</span><span class="value">{yesNo(settings.downloadWifiOnly)}</span>
              </button>
            ) : null}
            {!isHandheld ? <button data-nav class="setting" data-row
              onClick={() => setSettings({ ...settings, navSound: !settings.navSound })}>
              <span>{t('settings.navSound')}</span><span class="value">{yesNo(settings.navSound)}</span>
            </button> : null}
            {!isHandheld ? <button data-nav class="setting" data-row
              onClick={() => setSettings({ ...settings, screensaver: !settings.screensaver })}>
              <span>{t('settings.screensaver')}</span><span class="value">{settings.screensaver ? t('settings.after4min') : t('app.no')}</span>
            </button> : null}
            {accountCount > 1 ? (
              <button data-nav class="setting" data-row onClick={switchProfile}>
                <span>{t('settings.switchProfile')}</span><span class="value">{t('settings.profiles', { n: accountCount })}</span>
              </button>
            ) : null}
            <button data-nav class="setting" data-row onClick={addProfile}>
              <span>{t('settings.addProfile')}</span><span class="value">{t('settings.otherUser')}</span>
            </button>
            <button data-nav class="setting danger" data-row onClick={logout}>
              <span>{t('settings.signOut')}</span><span class="value">{session.userName}</span>
            </button>
          </div>
          <p class="dim small about">
            Aurora {APP_VERSION} · {isHandheld ? 'Android' : isAndroid ? 'Android TV' : isWebOS ? 'LG webOS' : 'Browser'}
          </p>
        </div>
        <div class="page-end" />
      </div>
    </div>
  )
}
