/**
 * On-screen text. Each language is one file next to this one (en.ts is the reference).
 * To add a language: copy en.ts, translate it, import it here and add it to LANGUAGES.
 */
import en, { type Strings } from './en'
import it from './it'

export type TextKey = keyof Strings

/** Languages offered in Settings, in this order. `code` is also used for dates and language names. */
export const LANGUAGES: { code: string; name: string; strings: Strings }[] = [
  { code: 'en', name: 'English', strings: en },
  { code: 'it', name: 'Italiano', strings: it },
]

let current = LANGUAGES[0]

/** Switch language (unknown codes fall back to English). */
export function setLanguage(code: string) {
  current = LANGUAGES.find((l) => l.code === code) || LANGUAGES[0]
  try { document.documentElement.lang = current.code } catch { /* no document */ }
}

/** Code of the language in use, for dates, times and language names (e.g. "it"). */
export const locale = () => current.code

/** Text for a key in the language in use; {name} placeholders are filled from vars. */
export function t(key: TextKey, vars?: Record<string, string | number>): string {
  const s = current.strings[key] ?? en[key] ?? key
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s
}

/** Name of a language in the language in use, e.g. "jpn" → "Japanese" / "Giapponese". */
export function languageName(code: string): string {
  const iso = ({ ita: 'it', eng: 'en', jpn: 'ja', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', por: 'pt', kor: 'ko', chi: 'zh', zho: 'zh', rus: 'ru' } as Record<string, string>)[code] || code
  try {
    const n = new (Intl as any).DisplayNames([current.code], { type: 'language' }).of(iso)
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : code
  } catch { return code }
}
