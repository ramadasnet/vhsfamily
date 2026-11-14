// Resolve the visitor language and expose translation helpers as `$t` and `$i18n` (see useI18n).
// Order: `?lang=` query, the logged-in user's saved preference, the language cookie,
// Accept-Language (navigator languages in the browser), English.
import { defaultLocale, localeCookie, matchLocale, messageLoaders, negotiateLocale, translate, type Locale, type MessageKey, type MessageParams } from '~~/shared/i18n'

export default defineNuxtPlugin(async () => {
  const cookie = useCookie<string | null>(localeCookie, { maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', path: '/' })
  const route = useRoute()
  const router = useRouter()
  const session = useUserSession()
  const header = useRequestHeaders(['accept-language'])['accept-language']
  const queryLocale = matchLocale(langParam(useRequestURL()))
  const savedLocale = matchLocale(session.user.value?.locale)
  const locale = useState<Locale>('locale', () => queryLocale ?? savedLocale ?? matchLocale(cookie.value) ?? negotiateLocale(import.meta.client ? navigator.languages : header) ?? defaultLocale)
  if (queryLocale && cookie.value !== queryLocale) {
    cookie.value = queryLocale
  }
  // A `?lang=` link is an explicit choice: keep it as the user's preference too. Runs on the
  // client only — the SSR pass above may already have set the cookie, making the guards differ.
  if (import.meta.client && session.loggedIn.value && queryLocale && savedLocale !== queryLocale) {
    persist(queryLocale)
  }
  const messages = shallowRef(await messageLoaders[locale.value]())

  // Translate a key in the active language.
  const t = (key: MessageKey, params?: MessageParams): string => translate(messages.value, locale.value, key, params)

  // Switch language and remember it: cookie for everyone, `users.locale` when logged in.
  async function setLocale(next: Locale): Promise<void> {
    messages.value = await messageLoaders[next]()
    locale.value = next
    cookie.value = next
    await persist(next)
    // A `?lang=` in the address would win over the new preference on the next load.
    if (route.query.lang) {
      const { lang: _lang, ...query } = route.query
      await router.replace({ query })
    }
  }

  // Persist the choice server-side so it follows the account across browsers.
  async function persist(next: Locale): Promise<void> {
    if (!session.loggedIn.value) {
      return
    }
    try {
      await $fetch('/api/me', { method: 'PATCH', body: { locale: next } })
      await session.fetch()
    } catch {
      // A failed save keeps the cookie-only choice.
    }
  }

  // Date in the active language, for example "3 Nov 2026".
  function date(value: string | number | Date | undefined | null, options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }): string {
    if (!value) return ''
    const d = value instanceof Date ? value : new Date(value)
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale.value, options)
  }

  // Date and time in the active language, for example "3 Nov 2026, 21:38".
  function dateTime(value: string | number | Date | undefined | null, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }): string {
    return value ? new Date(value).toLocaleString(locale.value, options) : ''
  }

  return { provide: { t, i18n: { locale: readonly(locale), t, setLocale, date, dateTime } } }
})

// The `lang` query parameter. Server rendered error pages come from an internal request whose `url`
// parameter holds the original address, so its query is read too.
function langParam(url: URL): string | null {
  const original = url.searchParams.get('url')
  return url.searchParams.get('lang') ?? (original ? new URL(original, url.origin).searchParams.get('lang') : null)
}
