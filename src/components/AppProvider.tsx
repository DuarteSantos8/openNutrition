'use client'
// Session, preferences, translations and formatting for every signed-in screen.
import { IS_LOCAL } from '@/lib/client/local'
import { LocalBoot } from './LocalBoot'
import { DiaryNotOpen } from './RestoreBackup'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { loadLocale, translator, type T } from '@/i18n'
import { useLocaleLost, useLocaleReady, useT } from '@/i18n/client'
import { api, ApiError, askAhead, invalidate } from '@/lib/client/api'
import { onOutbox, setOutboxUser } from '@/lib/client/outbox'
import { isAway, subscribeAway } from '@/lib/client/serverAway'
import { errorText, toast } from './ui'
import { setMealTimesUser } from '@/lib/client/mealTimes'
import { makeFormat, setDayStart, todayPaths, type Fmt } from '@/lib/client/format'
import type { User } from '@/lib/client/types'
import { browserLocale } from '@/i18n/locales'
import { applyAccent } from '@/lib/accent'
import { hideBoot } from '@/lib/client/boot'

interface AppCtx {
  user: User
  setUser: (u: User) => void
  t: T
  fmt: Fmt
}

const Ctx = createContext<AppCtx | null>(null)

// the language of the last session starts loading with the page, next to /me, so a German phone
// does not wait for the account before it fetches German
const LAST_LOCALE = 'on-locale'
if (typeof window !== 'undefined') {
  try {
    const last = localStorage.getItem(LAST_LOCALE)
    if (last) void loadLocale(last)
  } catch {
    // private mode: the language loads once the account is there
  }
}

// the hour the day starts for the person of the last session: with it, today's diary can be asked for together with
// the account instead of after it (the screens only stand once the account is there). Another person's hour only
// means that one answer is not used.
const LAST_DAY_START = 'on-day-start'
let opened = false
function askForToday() {
  if (opened) return
  opened = true
  if (window.location.pathname !== '/' || window.location.search) return
  try {
    setDayStart(Number(localStorage.getItem(LAST_DAY_START)))
  } catch {
    // private mode: the usual midnight
  }
  askAhead(...todayPaths())
}

export function applyTheme(theme: string | undefined) {
  const el = document.documentElement
  if (!theme || theme === 'system') el.removeAttribute('data-theme')
  else el.setAttribute('data-theme', theme)
  try {
    localStorage.setItem('on-theme', theme ?? 'system')
  } catch {
    // private mode: the theme still applies once the account has loaded
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null)
  // "today" has to know the person's day start before any screen asks for it
  const setUser = useCallback((u: User) => {
    setDayStart(u.settings.dayStartHour)
    setMealTimesUser(u.id)
    setUserState(u)
  }, [])
  const [failed, setFailed] = useState<ApiError | null>(null)
  const router = useRouter()
  const pathname = usePathname()

  const load = useCallback(
    () =>
      api<{ user: User }>('/api/v1/me').then(
        (r) => {
          setUser(r.user)
          setFailed(null)
        },
        (e) => {
          if (e instanceof ApiError && e.status === 401 && (e.code === 'unauthenticated' || e.code === 'http_401')) return
          setFailed(e instanceof ApiError ? e : new ApiError(0, 'offline', 'offline'))
        },
      ),
    [setUser],
  )

  useEffect(() => {
    void load()
    askForToday()
    const onUnauth = () => router.replace(`/login?next=${encodeURIComponent(pathname)}`)
    window.addEventListener('on:unauthenticated', onUnauth)
    return () => window.removeEventListener('on:unauthenticated', onUnauth)
  }, [load, router, pathname])

  // offline writes belong to one account; sent once it is known, refreshed when they are in
  const userId = user?.id ?? null
  const locale = user?.locale ?? 'en'
  const ready = useLocaleReady(locale)
  useEffect(() => {
    setOutboxUser(userId)
    const t = translator(locale)
    onOutbox(
      () => invalidate('/api/v1/diary/', '/api/v1/analytics/', '/api/v1/stack', '/api/v1/intakes', '/api/v1/body-weights', '/api/v1/foods/recent', '/api/v1/foods/frequent', '/api/v1/recipes'),
      (label, message) => toast(t('sync.failed', { name: label || t('sync.change'), message }), true),
    )
  }, [userId, locale, ready])

  useEffect(() => {
    if (!user) return
    applyTheme(user.theme)
    applyAccent(user.settings.accent)
    document.documentElement.lang = user.locale
    try {
      localStorage.setItem(LAST_LOCALE, user.locale)
      localStorage.setItem(LAST_DAY_START, String(user.settings.dayStartHour ?? 0))
    } catch {}
  }, [user])

  // the screens wait for the person's language (one small chunk, usually already on its way)
  // (after a switch in Settings the old language stays on screen until the new one is there)
  const [shown, setShown] = useState<string | null>(null)
  // (before the account is there, `locale` is only a guess and counts for nothing)
  if (user && ready && shown !== locale) setShown(locale)
  // (and when it cannot be fetched at all, the app opens in English instead of not at all)
  const lost = useLocaleLost(locale)
  const tLocale = ready ? locale : (shown ?? (lost ? 'en' : null))
  const value = useMemo(() => {
    if (!user || !tLocale) return null
    return { user, setUser, t: translator(tLocale), fmt: makeFormat({ locale: user.locale, energyUnit: user.energyUnit, unitSystem: user.unitSystem }) }
  }, [user, setUser, tLocale])

  // the boot screen goes once there is something to show: the app, or why it could not load
  useEffect(() => {
    if (value || failed) hideBoot()
  }, [value, failed])

  if (!value) {
    if (failed) {
      return <NotStarted error={failed} retry={load} />
    }
    return (
      <div className="app" aria-busy="true" data-boot-wait>
        <div className="skeleton" style={{ height: 40, width: '50%', margin: '24px 0' }} />
        <div className="skeleton" style={{ height: 180, marginBottom: 12 }} />
        <div className="skeleton" style={{ height: 120 }} />
        {IS_LOCAL && <LocalBoot />}
      </div>
    )
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** Nothing came back at the start. The account is not known then, but its language is from last time. */
function NotStarted({ error, retry }: { error: ApiError; retry: () => Promise<void> }) {
  const [last] = useState(() => {
    try {
      return localStorage.getItem(LAST_LOCALE)
    } catch {
      return null
    }
  })
  const t = useT(last ?? browserLocale())
  // the server is asked again in the background: once it answers, the app opens by itself
  useEffect(() => subscribeAway(() => void (!isAway() && retry())), [retry])
  if (IS_LOCAL && !error.offline) return <DiaryNotOpen t={t} />
  return (
    <div className="app">
      <div className="empty" style={{ marginTop: '30vh' }}>
        <b>{error.offline ? t('common.offlineShort') : error.status === 404 ? t('error.server') : errorText(error, t)}</b>
        <button className="btn tinted sm" style={{ marginTop: 12 }} onClick={retry}>
          {t('common.retry')}
        </button>
      </div>
    </div>
  )
}

export function useApp(): AppCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useApp outside AppProvider')
  return c
}
