// The server picker's logic, without the page or Capacitor: what counts as a server address, what
// an openNutrition server answers, and the picker's words. Tested in tests/unit/mobile-shell.test.ts.

export type AddressError = 'empty' | 'invalid' | 'insecure' | 'credentials'
export type AddressResult = { ok: true; url: string } | { ok: false; reason: AddressError }

/**
 * What a server answered: ours and up, ours with its database down, something else, or nothing.
 * Behind Cloudflare Access: 'access' wants a service token, 'token' refused the one it got, and
 * 'strict' took it but gives no session for it (Access's strict service token authentication).
 */
export type Probe = 'ok' | 'down' | 'other' | 'unreachable' | 'access' | 'token' | 'strict'

const PRIVATE_V4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  // carrier-grade NAT, where Tailscale puts its devices (100.64.0.0/10)
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
]

/**
 * A host on the person's own network: localhost, a name without a dot ("nas"), *.local, a private
 * IPv4 address, or an IPv6 loopback, unique-local or link-local one. Only these may be plain
 * http:// (Info.plist allows local networking, nothing else); `host` is URL.hostname.
 */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost')) return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return PRIVATE_V4.some((re) => re.test(h))
  if (h.includes(':')) return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)
  return !h.includes('.')
}

/**
 * What the person typed, as the server's origin ("https://food.example.org"): https:// is added when
 * no scheme is given (http:// for a local address, where a home server usually has no certificate),
 * a path is dropped (openNutrition always runs at the root of its address), and plain http:// on the
 * internet is refused, since a diary and a session cookie must not travel in the clear.
 */
export function normalizeServerUrl(input: string): AddressResult {
  const raw = input.trim()
  if (!raw) return { ok: false, reason: 'empty' }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
  let url: URL
  try {
    if (hasScheme) url = new URL(raw)
    else {
      const probe = new URL('http://' + raw)
      url = new URL((isLocalHost(probe.hostname) ? 'http://' : 'https://') + raw)
    }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'invalid' }
  if (!url.hostname || /\s/.test(raw)) return { ok: false, reason: 'invalid' }
  if (url.username || url.password) return { ok: false, reason: 'credentials' }
  if (url.protocol === 'http:' && !isLocalHost(url.hostname)) return { ok: false, reason: 'insecure' }
  return { ok: true, url: url.origin }
}

/**
 * /api/v1/health of an openNutrition server answers { ok: true, app: 'openNutrition' } (503 and
 * ok: false while its database is away). A server from before the app field answers only ok: true:
 * 'legacy', and the web app manifest decides (isOpenNutritionManifest).
 */
export function classifyHealth(status: number, body: unknown): Probe | 'legacy' {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  if (status === 200 && b?.app === 'openNutrition' && b.ok === true) return 'ok'
  if (status === 503 && b?.ok === false) return 'down'
  if (status === 200 && b?.ok === true && b.app === undefined) return 'legacy'
  return 'other'
}

export function isOpenNutritionManifest(body: unknown): boolean {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  return !!b && [b.name, b.short_name].some((v) => typeof v === 'string' && /opennutrition/i.test(v))
}

/**
 * Did Cloudflare Access answer instead of the server? The same signs openGym's app goes by: the sign-in
 * page it redirects to, or a 401 or 403 from Cloudflare that is not the server's own JSON answer.
 */
export function isAccessAnswer(status: number, url: unknown, headers: unknown, body: unknown): boolean {
  try {
    const u = new URL(String(url))
    if (u.hostname.toLowerCase().endsWith('.cloudflareaccess.com') || u.pathname.startsWith('/cdn-cgi/access/')) return true
  } catch { /* no address in the answer: the rest decides */ }
  if (status !== 401 && status !== 403) return false
  if (body && typeof body === 'object') return false
  if (!headers || typeof headers !== 'object') return false
  return Object.entries(headers as Record<string, unknown>).some(([k, v]) => {
    const name = k.toLowerCase()
    return name === 'cf-ray' || name === 'cf-access-domain' || (name === 'www-authenticate' && /cloudflareaccess/i.test(String(v)))
  })
}

/**
 * What a sign-in with a service token came to (OnServer.accessSignIn). 'nosession': the server
 * answered, but no Access session came with it, so either there is no Access or it is strict.
 * 'legacy' as in classifyHealth: the manifest decides.
 */
export function classifySignIn(status: number, body: unknown, signedIn: boolean): Probe | 'nosession' | 'legacy' {
  // Access answers for itself with a redirect to its sign-in or a refusal; openNutrition's health never does
  if ((status >= 300 && status < 400) || status === 401 || status === 403) return 'token'
  const kind = classifyHealth(status, body)
  return (kind === 'ok' || kind === 'legacy') && !signedIn ? 'nosession' : kind
}

export const LOCALES = ['en', 'de', 'fr', 'it', 'es', 'pt', 'vi', 'zh-Hans', 'zh-Hant'] as const
export type Locale = (typeof LOCALES)[number]

/** The first of the phone's languages the picker speaks, English otherwise. */
export function pickLocale(languages: readonly string[]): Locale {
  for (const l of languages) {
    const tag = l.trim().toLowerCase()
    if (tag === 'zh' || tag.startsWith('zh-')) {
      // Chinese by script: Hans is Simplified; Hant and the Taiwan/Hong Kong/Macao regions are
      // Traditional; without a zh-Hant pack they would fall back to Simplified.
      const wanted = /^zh-(hant|tw|hk|mo)(-|$)/.test(tag) ? 'zh-Hant' : 'zh-Hans'
      if ((LOCALES as readonly string[]).includes(wanted)) return wanted as Locale
      if ((LOCALES as readonly string[]).includes('zh-Hans')) return 'zh-Hans'
      continue
    }
    const base = tag.split('-')[0] as Locale
    if ((LOCALES as readonly string[]).includes(base)) return base
  }
  return 'en'
}

const EN = {
  title: 'Connect to my server',
  lead: 'openNutrition keeps your diary on your own server. Enter its address to sign in.',
  label: 'Server address',
  placeholder: 'food.example.org',
  connect: 'Connect',
  checking: 'Checking…',
  opening: 'Opening {host}…',
  'err.empty': 'Enter the address of your openNutrition server.',
  'err.invalid': 'That does not look like a web address.',
  'err.insecure': 'Use https:// for a server on the internet. Plain http:// only works on your home network.',
  'err.credentials': 'Leave the name and password out of the address; you sign in on the next screen.',
  'err.unreachable': 'No answer from {host}. Check the address, and that this phone can reach it (VPN, Wi-Fi).',
  'err.down': '{host} is openNutrition, but its database is not answering right now. Try again in a minute.',
  'err.other': '{host} answers, but it is not an openNutrition server.',
  offlineTitle: 'Your server is not answering',
  offlineLead: 'openNutrition could not reach {host}. Check your connection or VPN, then try again.',
  retry: 'Try again',
  change: 'Use another server',
  local: 'Use on this phone only',
  localHint: 'No server and no account. Everything stays on this phone, and it works without internet. Other devices cannot see it. Meal photo analysis then needs your own AI key.',
  localOpening: 'Getting your phone ready…',
  selfHost: 'No server yet? openNutrition is free software you run yourself, with Docker.',
  selfHostLink: 'How to set one up',
  current: 'Current server',
  currentLocal: 'On this phone only',
  continueTo: 'Continue to {host}',
  continueLocal: 'Continue on this phone',
  'st.ok': 'openNutrition is answering.',
  found: '{host} is an openNutrition server.',
  localNote: 'Your diary stays on this phone, no server needed.',
  otherLabel: 'Another server',
  how: 'How do you want to use openNutrition?',
  settings: 'Connection settings',
  save: 'Save',
  remove: 'Remove',
  cancel: 'Cancel',
  accessHost: 'Sent only to {host}, never to another server.',
  accessHint: 'Only if your server is behind Cloudflare Access: the service token this phone signs in with. Kept in this phone’s secure storage.',
  'err.access': '{host} is behind Cloudflare Access. Enter its service token under Cloudflare Access.',
  'err.token': 'Cloudflare Access did not accept the service token for {host}. Check both values and the Service Auth policy.',
  'err.strict': 'Cloudflare Access took the token but gives the app no session. Turn off strict service token authentication for {host}.',
  'err.accessPair': 'Enter both the Client ID and the Client Secret.',
  'err.accessHttps': 'A service token only works with an https:// address.',
} as const

export type MessageKey = keyof typeof EN
type Pack = Record<MessageKey, string>

const PACKS: Record<Locale, Pack> = {
  en: EN,
  de: {
    title: 'Mit meinem Server verbinden',
    lead: 'openNutrition speichert dein Tagebuch auf deinem eigenen Server. Gib seine Adresse ein, um dich anzumelden.',
    label: 'Serveradresse',
    placeholder: 'essen.example.org',
    connect: 'Verbinden',
    checking: 'Wird geprüft…',
    opening: '{host} wird geöffnet…',
    'err.empty': 'Gib die Adresse deines openNutrition-Servers ein.',
    'err.invalid': 'Das sieht nicht nach einer Webadresse aus.',
    'err.insecure': 'Nimm https:// für einen Server im Internet. Reines http:// geht nur im Heimnetz.',
    'err.credentials': 'Lass Name und Passwort aus der Adresse weg; anmelden kannst du dich gleich danach.',
    'err.unreachable': 'Keine Antwort von {host}. Prüf die Adresse und ob dieses Handy ihn erreicht (VPN, WLAN).',
    'err.down': '{host} ist openNutrition, aber seine Datenbank antwortet gerade nicht. Versuch es in einer Minute nochmal.',
    'err.other': '{host} antwortet, ist aber kein openNutrition-Server.',
    offlineTitle: 'Dein Server antwortet nicht',
    offlineLead: 'openNutrition hat {host} nicht erreicht. Prüf deine Verbindung oder dein VPN und versuch es nochmal.',
    retry: 'Nochmal versuchen',
    change: 'Anderen Server nehmen',
    local: 'Nur auf diesem Handy nutzen',
    localHint: 'Kein Server und kein Konto. Alles bleibt auf diesem Handy und läuft auch ohne Internet. Andere Geräte sehen es nicht. Die Foto-Analyse braucht dann deinen eigenen KI-Schlüssel.',
    localOpening: 'Dein Handy wird vorbereitet…',
    selfHost: 'Noch kein Server? openNutrition ist freie Software, die du selbst betreibst, mit Docker.',
    selfHostLink: 'So richtest du ihn ein',
    current: 'Aktueller Server',
    currentLocal: 'Nur auf diesem Handy',
    continueTo: 'Weiter zu {host}',
    continueLocal: 'Auf diesem Handy weiter',
    'st.ok': 'openNutrition antwortet.',
    found: '{host} ist ein openNutrition-Server.',
    localNote: 'Dein Tagebuch bleibt auf diesem Handy, ohne Server.',
    otherLabel: 'Anderer Server',
    how: 'Wie möchtest du openNutrition nutzen?',
    settings: 'Verbindungseinstellungen',
    save: 'Speichern',
    remove: 'Entfernen',
    cancel: 'Abbrechen',
    accessHost: 'Geht nur an {host}, nie an einen anderen Server.',
    accessHint: 'Nur nötig, wenn dein Server hinter Cloudflare Access steht: das Service-Token, mit dem sich dieses Handy anmeldet. Es liegt im sicheren Speicher des Handys.',
    'err.access': '{host} liegt hinter Cloudflare Access. Trag das Service-Token unter Cloudflare Access ein.',
    'err.token': 'Cloudflare Access hat das Service-Token für {host} nicht angenommen. Prüf beide Werte und die Service-Auth-Richtlinie.',
    'err.strict': 'Cloudflare Access hat das Token angenommen, gibt der App aber keine Sitzung. Schalte die strikte Service-Token-Prüfung für {host} aus.',
    'err.accessPair': 'Trag sowohl die Client-ID als auch das Client Secret ein.',
    'err.accessHttps': 'Ein Service-Token geht nur mit einer https://-Adresse.',
  },
  fr: {
    title: 'Se connecter à mon serveur',
    lead: 'openNutrition garde ton journal sur ton propre serveur. Saisis son adresse pour te connecter.',
    label: 'Adresse du serveur',
    placeholder: 'repas.example.org',
    connect: 'Connecter',
    checking: 'Vérification…',
    opening: 'Ouverture de {host}…',
    'err.empty': 'Saisis l’adresse de ton serveur openNutrition.',
    'err.invalid': 'Cela ne ressemble pas à une adresse web.',
    'err.insecure': 'Utilise https:// pour un serveur sur Internet. http:// ne marche que sur ton réseau local.',
    'err.credentials': 'Laisse le nom et le mot de passe hors de l’adresse ; tu te connectes à l’écran suivant.',
    'err.unreachable': 'Pas de réponse de {host}. Vérifie l’adresse et que ce téléphone peut l’atteindre (VPN, Wi-Fi).',
    'err.down': '{host} est bien openNutrition, mais sa base de données ne répond pas. Réessaie dans une minute.',
    'err.other': '{host} répond, mais ce n’est pas un serveur openNutrition.',
    offlineTitle: 'Ton serveur ne répond pas',
    offlineLead: 'openNutrition n’a pas pu joindre {host}. Vérifie ta connexion ou ton VPN, puis réessaie.',
    retry: 'Réessayer',
    change: 'Utiliser un autre serveur',
    local: 'Utiliser sur ce téléphone seulement',
    localHint: 'Pas de serveur ni de compte. Tout reste sur ce téléphone et fonctionne sans Internet. Les autres appareils ne le voient pas. L’analyse des photos demande alors ta propre clé d’IA.',
    localOpening: 'Préparation de ton téléphone…',
    selfHost: 'Pas encore de serveur ? openNutrition est un logiciel libre que tu héberges toi-même, avec Docker.',
    selfHostLink: 'Comment l’installer',
    current: 'Serveur actuel',
    currentLocal: 'Sur ce téléphone seulement',
    continueTo: 'Continuer vers {host}',
    continueLocal: 'Continuer sur ce téléphone',
    'st.ok': 'openNutrition répond.',
    found: '{host} est un serveur openNutrition.',
    localNote: 'Ton journal reste sur ce téléphone, sans serveur.',
    otherLabel: 'Un autre serveur',
    how: 'Comment veux-tu utiliser openNutrition ?',
    settings: 'Réglages de connexion',
    save: 'Enregistrer',
    remove: 'Retirer',
    cancel: 'Annuler',
    accessHost: 'Envoyé uniquement à {host}, jamais à un autre serveur.',
    accessHint: 'Uniquement si ton serveur est derrière Cloudflare Access : le jeton de service avec lequel ce téléphone se connecte. Il reste dans le stockage sécurisé du téléphone.',
    'err.access': '{host} est derrière Cloudflare Access. Saisis son jeton de service sous Cloudflare Access.',
    'err.token': 'Cloudflare Access a refusé le jeton de service pour {host}. Vérifie les deux valeurs et la règle Service Auth.',
    'err.strict': 'Cloudflare Access a accepté le jeton mais ne donne pas de session à l’app. Désactive l’authentification stricte par jeton de service pour {host}.',
    'err.accessPair': 'Saisis à la fois le Client ID et le Client Secret.',
    'err.accessHttps': 'Un jeton de service ne marche qu’avec une adresse https://.',
  },
  it: {
    title: 'Connettiti al mio server',
    lead: 'openNutrition tiene il tuo diario sul tuo server. Inserisci il suo indirizzo per accedere.',
    label: 'Indirizzo del server',
    placeholder: 'cibo.example.org',
    connect: 'Collega',
    checking: 'Verifica…',
    opening: 'Apertura di {host}…',
    'err.empty': 'Inserisci l’indirizzo del tuo server openNutrition.',
    'err.invalid': 'Non sembra un indirizzo web.',
    'err.insecure': 'Usa https:// per un server su Internet. http:// funziona solo nella rete di casa.',
    'err.credentials': 'Lascia nome e password fuori dall’indirizzo; accedi nella schermata successiva.',
    'err.unreachable': 'Nessuna risposta da {host}. Controlla l’indirizzo e che questo telefono lo raggiunga (VPN, Wi-Fi).',
    'err.down': '{host} è openNutrition, ma il suo database ora non risponde. Riprova tra un minuto.',
    'err.other': '{host} risponde, ma non è un server openNutrition.',
    offlineTitle: 'Il tuo server non risponde',
    offlineLead: 'openNutrition non ha raggiunto {host}. Controlla la connessione o la VPN e riprova.',
    retry: 'Riprova',
    change: 'Usa un altro server',
    local: 'Usa solo su questo telefono',
    localHint: 'Nessun server e nessun account. Tutto resta su questo telefono e funziona senza Internet. Gli altri dispositivi non lo vedono. L’analisi delle foto richiede allora una tua chiave IA.',
    localOpening: 'Preparazione del telefono…',
    selfHost: 'Non hai ancora un server? openNutrition è software libero che ospiti tu, con Docker.',
    selfHostLink: 'Come configurarlo',
    current: 'Server attuale',
    currentLocal: 'Solo su questo telefono',
    continueTo: 'Continua su {host}',
    continueLocal: 'Continua su questo telefono',
    'st.ok': 'openNutrition risponde.',
    found: '{host} è un server openNutrition.',
    localNote: 'Il tuo diario resta su questo telefono, senza server.',
    otherLabel: 'Un altro server',
    how: 'Come vuoi usare openNutrition?',
    settings: 'Impostazioni di connessione',
    save: 'Salva',
    remove: 'Rimuovi',
    cancel: 'Annulla',
    accessHost: 'Inviato solo a {host}, mai a un altro server.',
    accessHint: 'Solo se il tuo server è dietro Cloudflare Access: il token di servizio con cui questo telefono accede. Resta nell’archivio sicuro del telefono.',
    'err.access': '{host} è dietro Cloudflare Access. Inserisci il token di servizio in Cloudflare Access.',
    'err.token': 'Cloudflare Access non ha accettato il token di servizio per {host}. Controlla i due valori e la regola Service Auth.',
    'err.strict': 'Cloudflare Access ha accettato il token ma non dà una sessione all’app. Disattiva l’autenticazione rigorosa dei token di servizio per {host}.',
    'err.accessPair': 'Inserisci sia il Client ID sia il Client Secret.',
    'err.accessHttps': 'Un token di servizio funziona solo con un indirizzo https://.',
  },
  es: {
    title: 'Conectar a mi servidor',
    lead: 'openNutrition guarda tu diario en tu propio servidor. Escribe su dirección para iniciar sesión.',
    label: 'Dirección del servidor',
    placeholder: 'comida.example.org',
    connect: 'Conectar',
    checking: 'Comprobando…',
    opening: 'Abriendo {host}…',
    'err.empty': 'Escribe la dirección de tu servidor openNutrition.',
    'err.invalid': 'Eso no parece una dirección web.',
    'err.insecure': 'Usa https:// para un servidor en Internet. http:// solo funciona en tu red de casa.',
    'err.credentials': 'Deja el nombre y la contraseña fuera de la dirección; inicias sesión en la siguiente pantalla.',
    'err.unreachable': 'Sin respuesta de {host}. Revisa la dirección y que este teléfono pueda llegar a él (VPN, wifi).',
    'err.down': '{host} es openNutrition, pero su base de datos no responde ahora. Prueba otra vez en un minuto.',
    'err.other': '{host} responde, pero no es un servidor openNutrition.',
    offlineTitle: 'Tu servidor no responde',
    offlineLead: 'openNutrition no pudo llegar a {host}. Revisa tu conexión o VPN y prueba otra vez.',
    retry: 'Reintentar',
    change: 'Usar otro servidor',
    local: 'Usar solo en este teléfono',
    localHint: 'Sin servidor y sin cuenta. Todo se queda en este teléfono y funciona sin Internet. Otros dispositivos no lo ven. El análisis de fotos necesita entonces tu propia clave de IA.',
    localOpening: 'Preparando tu teléfono…',
    selfHost: '¿Aún sin servidor? openNutrition es software libre que alojas tú, con Docker.',
    selfHostLink: 'Cómo montarlo',
    current: 'Servidor actual',
    currentLocal: 'Solo en este teléfono',
    continueTo: 'Seguir a {host}',
    continueLocal: 'Seguir en este teléfono',
    'st.ok': 'openNutrition responde.',
    found: '{host} es un servidor openNutrition.',
    localNote: 'Tu diario se queda en este teléfono, sin servidor.',
    otherLabel: 'Otro servidor',
    how: '¿Cómo quieres usar openNutrition?',
    settings: 'Ajustes de conexión',
    save: 'Guardar',
    remove: 'Quitar',
    cancel: 'Cancelar',
    accessHost: 'Solo se envía a {host}, nunca a otro servidor.',
    accessHint: 'Solo si tu servidor está detrás de Cloudflare Access: el token de servicio con el que este teléfono inicia sesión. Se guarda en el almacenamiento seguro del teléfono.',
    'err.access': '{host} está detrás de Cloudflare Access. Introduce su token de servicio en Cloudflare Access.',
    'err.token': 'Cloudflare Access no aceptó el token de servicio para {host}. Revisa los dos valores y la política Service Auth.',
    'err.strict': 'Cloudflare Access aceptó el token, pero no da una sesión a la app. Desactiva la autenticación estricta con token de servicio para {host}.',
    'err.accessPair': 'Introduce tanto el Client ID como el Client Secret.',
    'err.accessHttps': 'Un token de servicio solo funciona con una dirección https://.',
  },
  pt: {
    title: 'Ligar ao meu servidor',
    lead: 'O openNutrition guarda o teu diário no teu próprio servidor. Escreve o endereço dele para entrar.',
    label: 'Endereço do servidor',
    placeholder: 'comida.example.org',
    connect: 'Ligar',
    checking: 'A verificar…',
    opening: 'A abrir {host}…',
    'err.empty': 'Escreve o endereço do teu servidor openNutrition.',
    'err.invalid': 'Isso não parece um endereço web.',
    'err.insecure': 'Usa https:// para um servidor na Internet. http:// só funciona na rede de casa.',
    'err.credentials': 'Deixa o nome e a palavra-passe fora do endereço; entras no ecrã seguinte.',
    'err.unreachable': 'Sem resposta de {host}. Confirma o endereço e que este telefone o alcança (VPN, Wi-Fi).',
    'err.down': '{host} é openNutrition, mas a base de dados não está a responder. Tenta outra vez daqui a um minuto.',
    'err.other': '{host} responde, mas não é um servidor openNutrition.',
    offlineTitle: 'O teu servidor não responde',
    offlineLead: 'O openNutrition não chegou a {host}. Confirma a ligação ou a VPN e tenta outra vez.',
    retry: 'Tentar outra vez',
    change: 'Usar outro servidor',
    local: 'Usar só neste telefone',
    localHint: 'Sem servidor e sem conta. Tudo fica neste telefone e funciona sem Internet. Outros dispositivos não o veem. A análise de fotos precisa então da tua própria chave de IA.',
    localOpening: 'A preparar o teu telefone…',
    selfHost: 'Ainda sem servidor? O openNutrition é software livre que alojas tu, com Docker.',
    selfHostLink: 'Como o instalar',
    current: 'Servidor atual',
    currentLocal: 'Só neste telefone',
    continueTo: 'Continuar para {host}',
    continueLocal: 'Continuar neste telefone',
    'st.ok': 'O openNutrition está a responder.',
    found: '{host} é um servidor openNutrition.',
    localNote: 'O teu diário fica neste telefone, sem servidor.',
    otherLabel: 'Outro servidor',
    how: 'Como queres usar o openNutrition?',
    settings: 'Definições de ligação',
    save: 'Guardar',
    remove: 'Remover',
    cancel: 'Cancelar',
    accessHost: 'Enviado só para {host}, nunca para outro servidor.',
    accessHint: 'Só se o teu servidor estiver atrás do Cloudflare Access: o token de serviço com que este telefone entra. Fica guardado no armazenamento seguro do telefone.',
    'err.access': '{host} está atrás do Cloudflare Access. Introduz o token de serviço em Cloudflare Access.',
    'err.token': 'O Cloudflare Access não aceitou o token de serviço para {host}. Confirma os dois valores e a política Service Auth.',
    'err.strict': 'O Cloudflare Access aceitou o token, mas não dá uma sessão à app. Desliga a autenticação estrita por token de serviço para {host}.',
    'err.accessPair': 'Introduz o Client ID e o Client Secret.',
    'err.accessHttps': 'Um token de serviço só funciona com um endereço https://.',
  },
  vi: {
    title: 'Kết nối với máy chủ của tôi',
    lead: 'openNutrition lưu nhật ký của bạn trên máy chủ của chính bạn. Nhập địa chỉ máy chủ để đăng nhập.',
    label: 'Địa chỉ máy chủ',
    placeholder: 'dinhduong.example.org',
    connect: 'Kết nối',
    checking: 'Đang kiểm tra…',
    opening: 'Đang mở {host}…',
    'err.empty': 'Nhập địa chỉ máy chủ openNutrition của bạn.',
    'err.invalid': 'Đây không giống một địa chỉ web.',
    'err.insecure': 'Dùng https:// cho máy chủ trên Internet. http:// chỉ dùng được trong mạng gia đình.',
    'err.credentials': 'Đừng đưa tên đăng nhập và mật khẩu vào địa chỉ, bạn sẽ đăng nhập ở màn hình sau.',
    'err.unreachable': '{host} không phản hồi. Kiểm tra lại địa chỉ và xem điện thoại này có kết nối tới được không (VPN, Wi-Fi).',
    'err.down': '{host} là openNutrition, nhưng cơ sở dữ liệu không phản hồi. Thử lại sau một phút.',
    'err.other': '{host} có phản hồi, nhưng không phải máy chủ openNutrition.',
    offlineTitle: 'Máy chủ của bạn không phản hồi',
    offlineLead: 'openNutrition không kết nối được tới {host}. Kiểm tra mạng hoặc VPN rồi thử lại.',
    retry: 'Thử lại',
    change: 'Dùng máy chủ khác',
    local: 'Chỉ dùng trên điện thoại này',
    localHint: 'Không cần máy chủ, không cần tài khoản. Mọi thứ nằm trên điện thoại này và chạy được khi không có Internet. Thiết bị khác sẽ không thấy. Khi đó phân tích ảnh cần khóa AI của riêng bạn.',
    localOpening: 'Đang chuẩn bị điện thoại của bạn…',
    selfHost: 'Chưa có máy chủ? openNutrition là phần mềm tự do, bạn tự cài bằng Docker.',
    selfHostLink: 'Cách cài đặt',
    current: 'Máy chủ hiện tại',
    currentLocal: 'Chỉ trên điện thoại này',
    continueTo: 'Tiếp tục tới {host}',
    continueLocal: 'Tiếp tục trên điện thoại này',
    'st.ok': 'openNutrition đang phản hồi.',
    found: '{host} là một máy chủ openNutrition.',
    localNote: 'Nhật ký của bạn nằm trên điện thoại này, không cần máy chủ.',
    otherLabel: 'Máy chủ khác',
    how: 'Bạn muốn sử dụng openNutrition như thế nào?',
    settings: 'Cài đặt kết nối',
    save: 'Lưu',
    remove: 'Xóa',
    cancel: 'Hủy',
    accessHost: 'Chỉ gửi đến {host}, tuyệt đối không gửi đến máy chủ khác.',
    accessHint: 'Chỉ áp dụng nếu máy chủ nằm sau Cloudflare Access: service token mà điện thoại này dùng để đăng nhập. Được lưu an toàn trong bộ nhớ thiết bị.',
    'err.access': '{host} nằm sau Cloudflare Access. Nhập service token trong mục Cloudflare Access.',
    'err.token': 'Cloudflare Access không chấp nhận service token cho {host}. Kiểm tra cả hai giá trị và chính sách Service Auth.',
    'err.strict': 'Cloudflare Access đã nhận token nhưng không cấp phiên cho ứng dụng. Hãy tắt xác thực service token nghiêm ngặt cho {host}.',
    'err.accessPair': 'Nhập cả Client ID và Client Secret.',
    'err.accessHttps': 'Service token chỉ dùng được với địa chỉ https://.',
  },
  'zh-Hans': {
    title: '连接到我的服务器',
    lead: 'openNutrition 把你的日记保存在你自己的服务器上。输入服务器地址即可登录。',
    label: '服务器地址',
    placeholder: 'yingyang.example.org',
    connect: '连接',
    checking: '正在检查…',
    opening: '正在打开 {host}…',
    'err.empty': '请输入你的 openNutrition 服务器地址。',
    'err.invalid': '这看起来不像一个网址。',
    'err.insecure': '公网服务器请用 https://。纯 http:// 只在家庭网络里可用。',
    'err.credentials': '不要把用户名和密码写进地址，下一步再登录。',
    'err.unreachable': '{host} 没有响应。请检查地址，并确认这台手机能连上它（VPN、Wi-Fi）。',
    'err.down': '{host} 是 openNutrition，但它的数据库暂时没有响应。请稍后再试。',
    'err.other': '{host} 有响应，但它不是 openNutrition 服务器。',
    offlineTitle: '你的服务器没有响应',
    offlineLead: 'openNutrition 连不上 {host}。请检查网络或 VPN 后重试。',
    retry: '重试',
    change: '换一个服务器',
    local: '只在这台手机上使用',
    localHint: '不需要服务器，也不需要账户。一切数据都留在这台手机上，没有网络也能用。其他设备看不到它。此时照片分析需要你自己的 AI 密钥。',
    localOpening: '正在准备你的手机…',
    selfHost: '还没有服务器？openNutrition 是用 Docker 自行搭建的自由软件。',
    selfHostLink: '如何搭建',
    current: '当前服务器',
    currentLocal: '仅在这台手机上',
    continueTo: '继续前往 {host}',
    continueLocal: '继续在这台手机上使用',
    'st.ok': 'openNutrition 正在响应。',
    found: '{host} 是 openNutrition 服务器。',
    localNote: '你的日记留在这台手机上，不需要服务器。',
    otherLabel: '另一个服务器',
    how: '你想如何使用 openNutrition？',
    settings: '连接设置',
    save: '保存',
    remove: '移除',
    cancel: '取消',
    accessHost: '只发送到 {host}，绝不会发给其他服务器。',
    accessHint: '仅当你的服务器位于 Cloudflare Access 之后才需要：这台手机用来登录的服务令牌。保存在这台手机的安全存储中。',
    'err.access': '{host} 位于 Cloudflare Access 之后。请在“Cloudflare Access”中填写服务令牌。',
    'err.token': 'Cloudflare Access 没有接受 {host} 的服务令牌。请检查这两个值和 Service Auth 策略。',
    'err.strict': 'Cloudflare Access 接受了令牌，但没有给应用会话。请为 {host} 关闭严格的服务令牌验证。',
    'err.accessPair': '请同时填写 Client ID 和 Client Secret。',
    'err.accessHttps': '服务令牌只能用于 https:// 地址。',
  },
  'zh-Hant': {
    title: '連線至我的伺服器',
    lead: 'openNutrition 把你的飲食日記存在你自己的伺服器上。輸入伺服器網址來登入。',
    label: '伺服器網址',
    placeholder: 'food.example.org',
    connect: '連線',
    checking: '檢查中…',
    opening: '正在開啟 {host}…',
    'err.empty': '請輸入你的 openNutrition 伺服器網址。',
    'err.invalid': '這看起來不像網址。',
    'err.insecure': '網路上的伺服器請用 https://。http:// 只能在家裡的網路使用。',
    'err.credentials': '網址裡不要放帳號和密碼，下一個畫面再登入。',
    'err.unreachable': '{host} 沒有回應。請檢查網址，以及這支手機連不連得到它（VPN、Wi-Fi）。',
    'err.down': '{host} 是 openNutrition，但資料庫目前沒有回應。請過一分鐘再試。',
    'err.other': '{host} 有回應，但它不是 openNutrition 伺服器。',
    offlineTitle: '你的伺服器沒有回應',
    offlineLead: 'openNutrition 連不到 {host}。請檢查網路或 VPN，再試一次。',
    retry: '再試一次',
    change: '改用其他伺服器',
    local: '只在這支手機上使用',
    localHint: '不需要伺服器，也不需要帳號。所有資料都留在這支手機上，沒有網路也能用，其他裝置看不到。這時餐點照片分析需要你自己的 AI 金鑰。',
    localOpening: '正在準備你的手機…',
    selfHost: '還沒有伺服器？openNutrition 是自由軟體，可以用 Docker 自己架。',
    selfHostLink: '架設方式',
    current: '目前的伺服器',
    currentLocal: '只在這支手機上',
    continueTo: '繼續前往 {host}',
    continueLocal: '在這支手機上繼續',
    'st.ok': 'openNutrition 有回應。',
    found: '{host} 是 openNutrition 伺服器。',
    localNote: '你的飲食日記留在這支手機上，不需要伺服器。',
    otherLabel: '其他伺服器',
    how: '你想如何使用 openNutrition？',
    settings: '連線設定',
    save: '儲存',
    remove: '移除',
    cancel: '取消',
    accessHost: '只會傳送到 {host}，絕不會傳給其他伺服器。',
    accessHint: '僅當你的伺服器位於 Cloudflare Access 之後才需要：這支手機用來登入的服務權杖。儲存在這支手機的安全儲存空間中。',
    'err.access': '{host} 位於 Cloudflare Access 之後。請在「Cloudflare Access」中填寫服務權杖。',
    'err.token': 'Cloudflare Access 沒有接受 {host} 的服務權杖。請檢查這兩個值和 Service Auth 政策。',
    'err.strict': 'Cloudflare Access 接受了權杖，但沒有給 App 工作階段。請為 {host} 關閉嚴格的服務權杖驗證。',
    'err.accessPair': '請同時填寫 Client ID 與 Client Secret。',
    'err.accessHttps': '服務權杖只能用於 https:// 網址。',
  },
}

export function messages(locale: Locale) {
  const pack = PACKS[locale] ?? EN
  return (key: MessageKey, vars: Record<string, string> = {}) => pack[key].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')
}

/** Every language has every message (the test checks the packs against English). */
export const PACK_KEYS = { en: Object.keys(EN), all: Object.fromEntries(LOCALES.map((l) => [l, Object.keys(PACKS[l])])) }

/** The host to name in a message: "food.example.org", or "192.168.1.20:3000" with its port. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
