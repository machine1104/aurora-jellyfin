import { render } from 'preact'
import { App } from './app'
import './styles.css'
import './refresh.css'
import { setLanguage } from './i18n'
import { loadSettings } from './store'

/** 1rem = 10 design pixels on a 1920-wide canvas, at any real resolution. */
function scale() {
  const w = window.innerWidth, h = window.innerHeight
  const unit = Math.min(w / 192, h / 108)
  document.documentElement.style.fontSize = unit + 'px'
}
scale()
window.addEventListener('resize', scale)
setLanguage(loadSettings().language)   // login and profile screens come before the settings are in use

render(<App />, document.getElementById('app')!)
