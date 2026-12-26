// The app's own first screen (capacitor://localhost on the iPhone, https://localhost on Android): the
// server picker on the first start, afterwards a short hop to the saved server; offline.html (Capacitor's
// errorPath) when that server does not load. Talks to the native side through window.Capacitor, like the
// server's pages do.
import { classifyHealth, classifySignIn, hostOf, isAccessAnswer, isOpenNutritionManifest, messages, normalizeServerUrl, pickLocale, type MessageKey, type Probe } from './server'

type Bridge = { nativePromise?: (plugin: string, method: string, options?: object) => Promise<unknown> }
const cap = (window as unknown as { Capacitor?: Bridge }).Capacitor
const t = messages(pickLocale(navigator.languages?.length ? navigator.languages : [navigator.language]))
// the project site (the repository is private for now)
const SELF_HOST_URL = 'https://opennutrition.duarte-santos.ch'

async function native<T>(plugin: string, method: string, options: object = {}): Promise<T> {
  if (!cap?.nativePromise) throw new Error('not in the app')
  // Plain data comes back from nativePromise, never a plugin proxy, so awaiting it is safe.
  return (await cap.nativePromise(plugin, method, options)) as T
}

async function savedServer(): Promise<string | null> {
  try {
    return (await native<{ url?: string }>('OnServer', 'get')).url ?? null
  } catch {
    // in a desktop browser (trying the shell out): remembered for this tab only
    return sessionStorage.getItem('on.server')
  }
}

/** Does this app carry the on-phone version, and is it the one in use? (Android; never in a browser) */
async function localState(): Promise<{ can: boolean; on: boolean }> {
  try {
    const r = await native<{ canLocal?: boolean; local?: boolean }>('OnServer', 'get')
    return { can: !!r.canLocal, on: !!r.local }
  } catch {
    return { can: false, on: false }
  }
}

/** The service token typed for a server behind Cloudflare Access. */
type Token = { accessId: string; accessSecret: string }

/** The id of the token saved with the server; its secret stays on the native side. */
async function savedAccessId(): Promise<string | null> {
  try {
    return (await native<{ accessId?: string }>('OnServer', 'get')).accessId ?? null
  } catch {
    return null
  }
}

async function saveServer(url: string, token: Token | null) {
  if (!cap?.nativePromise) return sessionStorage.setItem('on.server', url)
  await native('OnServer', 'set', { url, ...token })
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms)
    p.then((v) => { clearTimeout(id); resolve(v) }, (e) => { clearTimeout(id); reject(e) })
  })
}

/** GET as JSON. In the app through CapacitorHttp (native, so the server needs no CORS for the shell). */
async function getJson(url: string): Promise<{ status: number; data: unknown; access: boolean }> {
  if (cap?.nativePromise) {
    const r = await withTimeout(native<{ status: number; data: unknown; url?: string; headers?: unknown }>('CapacitorHttp', 'request', { url, method: 'GET', headers: { Accept: 'application/json' }, connectTimeout: 8000, readTimeout: 8000 }), 10000)
    let data = r.data
    if (typeof data === 'string') {
      try { data = JSON.parse(data) } catch { /* not JSON: classifyHealth calls it "other" */ }
    }
    return { status: r.status, data, access: isAccessAnswer(r.status, r.url, r.headers, data) }
  }
  const res = await withTimeout(fetch(url, { headers: { Accept: 'application/json' } }), 10000)
  const data: unknown = await res.json().catch(() => null)
  return { status: res.status, data, access: isAccessAnswer(res.status, res.url, null, data) }
}

/**
 * Signs in to the Cloudflare Access in front of the server, with the token typed or the saved one. The
 * session lands in the web view, so the server's pages then load as they always do.
 */
async function signIn(origin: string, token: Token | null): Promise<Probe> {
  const ask = async (options: object = {}) => {
    const r = await withTimeout(native<{ status: number; data: string; signedIn: boolean }>('OnServer', 'accessSignIn', { url: origin, ...token, ...options }), 10000)
    let data: unknown = r.data
    try { data = JSON.parse(r.data) } catch { /* a page, not what was asked for */ }
    return { ...r, data }
  }
  try {
    const r = await ask()
    const kind = classifySignIn(r.status, r.data, r.signedIn)
    if (kind === 'legacy') return isOpenNutritionManifest((await ask({ manifest: true })).data) ? 'ok' : 'other'
    if (kind !== 'nosession') return kind
    // without the token: Access in front gives no session for it, and anything else speaks for itself
    // (open: there is no Access, and the token is not needed)
    const plain = await probe(origin)
    return plain === 'access' ? 'strict' : plain
  } catch {
    return 'unreachable'
  }
}

async function probe(origin: string): Promise<Probe> {
  try {
    const h = await getJson(origin + '/api/v1/health')
    if (h.access) return 'access'
    const kind = classifyHealth(h.status, h.data)
    if (kind !== 'legacy') return kind
    const m = await getJson(origin + '/manifest.webmanifest')
    return isOpenNutritionManifest(m.data) ? 'ok' : 'other'
  } catch {
    return 'unreachable'
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

// 'opening' is the boot screen (src/lib/bootScreen.ts), up from the first paint: the kiwi builds
// itself while the app hops to the server, whose pages show the same picture until they can draw
function show(view: 'picker' | 'opening' | 'offline') {
  for (const v of ['picker', 'offline']) $(v).hidden = v !== view
  $('boot').hidden = view !== 'opening'
  while (view !== 'picker' && sheets.length) closeSheet()
}

function open(origin: string) {
  $('boot-text').textContent = t('opening', { host: hostOf(origin) })
  show('opening')
  location.replace(origin + '/')
}

function fill() {
  document.documentElement.lang = pickLocale(navigator.languages ?? [navigator.language])
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]')) el.textContent = t(el.dataset.t as MessageKey)
  for (const id of ['address', 'access-address']) {
    $<HTMLInputElement>(id).placeholder = t('placeholder')
    $(id).setAttribute('aria-label', t('label'))
  }
  $<HTMLAnchorElement>('self-host').href = SELF_HOST_URL
}

// The sheets, one over the other: closed by a tap beside them or Esc, and standing on the keyboard.
const sheets: string[] = []
// counts the sheets closed, so that a check still running when its sheet goes away changes nothing
let closed = 0
function openSheet(id: string, focus?: HTMLElement) {
  if (sheets.includes(id)) return
  sheets.push(id)
  $(id).hidden = false
  stack()
  // once the sheet has landed: a field focused earlier is revealed where the sheet is about to leave
  if (focus) setTimeout(() => { if (sheets.at(-1) === id) focus.focus() }, 400)
}
function closeSheet() {
  const id = sheets.pop()
  if (id) $(id).hidden = true
  closed++
  stack()
}
/** Only the topmost sheet, or the page without one, can be reached. */
function stack() {
  document.querySelector('main')!.inert = sheets.length > 0
  for (const id of sheets) $(id).inert = id !== sheets.at(-1)
}
for (const back of document.querySelectorAll<HTMLElement>('.mback')) back.onclick = closeSheet
for (const b of document.querySelectorAll<HTMLElement>('.cancel')) b.onclick = closeSheet
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet() })
const view = window.visualViewport
if (view) {
  const lift = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - view.height - view.offsetTop))}px`)
  view.addEventListener('resize', lift)
  view.addEventListener('scroll', lift)
}

async function start() {
  fill()
  const saved = await savedServer()
  const local = await localState()
  let accessId = saved ? await savedAccessId() : null
  const offline = document.body.dataset.mode === 'offline'
  const change = new URLSearchParams(location.search).has('change')
  const input = $<HTMLInputElement>('address')
  const error = $('error')
  const button = $<HTMLButtonElement>('connect')
  const accessAddress = $<HTMLInputElement>('access-address')
  const idField = $<HTMLInputElement>('access-id')
  const secretField = $<HTMLInputElement>('access-secret')
  const accessError = $('access-error')
  // A token saved for a server that is not connected yet. It waits here, not in the key store: the
  // native side keeps a token only together with the server it is for.
  let waiting: { origin: string; token: Token } | null = null
  let openAfterSave = false

  /** Asks a server the way the app will: with the token entered for it, the one it has, or none. */
  const ask = (origin: string): Promise<Probe> => {
    if (waiting?.origin === origin) return signIn(origin, waiting.token)
    return origin === saved && accessId ? signIn(origin, null) : probe(origin)
  }

  /** Opens the saved server; one behind Cloudflare Access gets a fresh session first. */
  async function openSaved(origin: string) {
    if (!accessId) return open(origin)
    $('boot-text').textContent = t('opening', { host: hostOf(origin) })
    show('opening')
    const r = await signIn(origin, null)
    if (r === 'token' || r === 'strict') return askForToken(origin, r)
    // not answering: its own address then brings up the offline screen
    open(origin)
  }

  /** The saved token no longer works: its sheet, filled in, so only the secret has to be typed. */
  function askForToken(origin: string, why: 'token' | 'strict') {
    showPicker()
    showAccess(origin)
    openAfterSave = true
    fail(accessError, t(`err.${why}`, { host: hostOf(origin) }))
  }

  // "Use on this phone only": no server, the app keeps everything itself. The app then starts
  // straight on its own pages (OnWebViewClient), and this screen only shows for "use another server".
  $('lead').textContent = t(local.can ? 'how' : 'lead')
  $('open-connect-text').textContent = t(saved || local.on ? 'otherLabel' : 'title')
  $('open-connect').onclick = () => openSheet('connect-sheet', input)
  $('open-connect').className = local.can || saved ? 'btn plain' : 'btn primary'
  $('open-settings').onclick = () => showAccess(saved ?? '')
  $('open-access').onclick = () => { const a = normalizeServerUrl(input.value); showAccess(a.ok ? a.url : '') }
  if (local.can) {
    $('use-local').hidden = $('local-hint').hidden = false
    $<HTMLButtonElement>('use-local').onclick = async () => {
      await native('OnServer', 'set', { url: 'local' })
      $('boot-text').textContent = t('localOpening')
      show('opening')
      location.replace('/')
    }
  }

  // The phone runs on its own, and this screen came up anyway: the first page of a start can be
  // answered before the app's own page rules are in place (seen on real phones, on every start).
  // Ask for the start page once more; `local=1` marks the second try, so a build that really has
  // no start page ends on the picker and not in a loop.
  const query = new URLSearchParams(location.search)
  if (local.on && !change && !offline && !query.has('local')) {
    $('boot-text').textContent = t('localOpening')
    show('opening')
    return location.replace('/?local=1')
  }

  if (offline && saved) {
    $('offline-lead').textContent = t('offlineLead', { host: hostOf(saved) })
    show('offline')
    $('retry').onclick = () => void openSaved(saved)
    $('change').onclick = () => { showPicker(); openSheet('connect-sheet', input) }
  } else if (saved && query.has('access')) {
    // Access keeps asking for a sign-in although the token was just used (OnServerPlugin)
    askForToken(saved, 'token')
  } else if (saved && !change) {
    void openSaved(saved)
  } else {
    showPicker()
  }

  // Which server the app uses now, and whether it answers: changing servers starts from here, and a
  // wrong or dead address is seen before anyone types a password into it.
  function showPicker() {
    show('picker')
    if (!saved && !local.on) return
    $('current').hidden = false
    const status = $('current-status')
    const go = $<HTMLButtonElement>('continue')
    if (local.on) {
      $('current-host').textContent = t('currentLocal')
      setStatus(status, 'ok', t('localNote'))
      go.textContent = t('continueLocal')
      go.onclick = () => { $('boot-text').textContent = t('localOpening'); show('opening'); location.replace('/') }
      return
    }
    const origin = saved as string
    $('current-host').textContent = hostOf(origin)
    go.textContent = t('continueTo', { host: hostOf(origin) })
    go.onclick = () => void openSaved(origin)
    setStatus(status, 'wait', t('checking'))
    void ask(origin).then((r) => {
      if (r === 'ok') setStatus(status, 'ok', t('st.ok'))
      else setStatus(status, 'bad', t(`err.${r}` as MessageKey, { host: hostOf(origin) }))
    })
  }

  // The address is tried while it is typed (once the typing pauses), so "Connect" only goes where an
  // openNutrition server really answers. Half-typed addresses say nothing.
  const live = $('live')
  let liveSeq = 0
  let liveTimer: ReturnType<typeof setTimeout> | undefined
  let lastOk: string | null = null
  const changed = () => {
    error.hidden = true
    clearTimeout(liveTimer)
    const seq = ++liveSeq
    const addr = normalizeServerUrl(input.value)
    if (!addr.ok) {
      live.hidden = true
      if (addr.reason === 'insecure' || addr.reason === 'credentials') setStatus(live, 'bad', t(`err.${addr.reason}` as MessageKey))
      return
    }
    live.hidden = true
    lastOk = null
    liveTimer = setTimeout(async () => {
      setStatus(live, 'wait', t('checking'))
      const r = await ask(addr.url)
      if (seq !== liveSeq) return
      lastOk = r === 'ok' ? addr.url : null
      if (r === 'ok') setStatus(live, 'ok', t('found', { host: hostOf(addr.url) }))
      else setStatus(live, 'bad', t(`err.${r}` as MessageKey, { host: hostOf(addr.url) }))
    }, 700)
  }
  input.oninput = changed

  function showAccess(origin: string) {
    const mine = waiting?.origin === origin ? waiting.token.accessId : origin === saved ? accessId : null
    // without an address in mind, the token waiting for its server
    const target = mine || !waiting ? origin : waiting.origin
    accessAddress.value = target
    idField.value = mine ?? (target === waiting?.origin ? waiting.token.accessId : '')
    secretField.value = target === waiting?.origin ? waiting.token.accessSecret : ''
    accessError.hidden = true
    openAfterSave = false
    accessChanged()
    openSheet('access-sheet', !target ? accessAddress : idField.value ? secretField : idField)
  }
  function accessChanged() {
    accessError.hidden = true
    const addr = normalizeServerUrl(accessAddress.value)
    $('access-host').hidden = !addr.ok
    if (addr.ok) $('access-host').textContent = t('accessHost', { host: hostOf(addr.url) })
    $('access-remove').hidden = !addr.ok || !(waiting?.origin === addr.url || (addr.url === saved && accessId))
  }
  accessAddress.oninput = idField.oninput = secretField.oninput = accessChanged

  $<HTMLFormElement>('access-form').onsubmit = async (e) => {
    e.preventDefault()
    const token: Token = { accessId: idField.value.trim(), accessSecret: secretField.value.trim() }
    if (!token.accessId || !token.accessSecret) return fail(accessError, t('err.accessPair'))
    const addr = normalizeServerUrl(accessAddress.value)
    if (!addr.ok) return fail(accessError, t(`err.${addr.reason}` as MessageKey))
    if (!addr.url.startsWith('https:')) return fail(accessError, t('err.accessHttps'))
    if (addr.url !== saved) {
      // on to the server it is for, which "Connect" then saves with it
      waiting = { origin: addr.url, token }
      closeSheet()
      input.value = addr.url
      changed()
      return openSheet('connect-sheet')
    }
    const save = $<HTMLButtonElement>('access-save')
    save.disabled = true
    save.textContent = t('checking')
    const before = closed
    const r = await signIn(saved, token)
    save.disabled = false
    save.textContent = t('save')
    if (closed !== before) return
    // the token there is stays until a new one has worked
    if (r !== 'ok') return fail(accessError, t(`err.${r}` as MessageKey, { host: hostOf(saved) }))
    try {
      await saveServer(saved, token)
    } catch (e) {
      return fail(accessError, String((e as Error)?.message ?? e))
    }
    accessId = token.accessId
    waiting = null
    if (openAfterSave) return open(saved)
    closeSheet()
    showPicker()
    changed()
  }

  $('access-remove').onclick = async () => {
    const addr = normalizeServerUrl(accessAddress.value)
    if (!addr.ok) return
    if (waiting?.origin === addr.url) waiting = null
    if (addr.url === saved && accessId) {
      try {
        await saveServer(saved, null)
      } catch (e) {
        return fail(accessError, String((e as Error)?.message ?? e))
      }
      accessId = null
    }
    closeSheet()
    if (saved) showPicker()
    changed()
  }

  $<HTMLFormElement>('form').onsubmit = async (e) => {
    e.preventDefault()
    error.hidden = true
    clearTimeout(liveTimer)
    const addr = normalizeServerUrl(input.value)
    if (!addr.ok) {
      live.hidden = true
      return fail(error, t(`err.${addr.reason}` as MessageKey))
    }
    // the token this try is made with: its sheet can still be opened meanwhile
    const mine = waiting
    if (lastOk !== addr.url) {
      liveSeq++
      live.hidden = true
      button.disabled = true
      button.textContent = t('checking')
      const before = closed
      const result = await ask(addr.url)
      button.disabled = false
      button.textContent = t('connect')
      if (waiting !== mine) return changed()
      if (closed !== before) return
      if (result !== 'ok') return fail(error, t(`err.${result}` as MessageKey, { host: hostOf(addr.url) }))
    }
    const token = mine?.origin === addr.url ? mine.token : null
    // the server in use keeps the token it has
    if (token || addr.url !== saved) {
      try {
        await saveServer(addr.url, token)
      } catch (e) {
        // the phone's key store refused: rare, and only the phone knows why
        return fail(error, String((e as Error)?.message ?? e))
      }
    }
    open(addr.url)
  }
}

function fail(el: HTMLElement, text: string) {
  el.textContent = text
  el.hidden = false
}

function setStatus(el: HTMLElement, kind: 'ok' | 'bad' | 'wait', text: string) {
  el.className = 'status ' + kind
  el.textContent = text
  el.hidden = false
}

void start()
