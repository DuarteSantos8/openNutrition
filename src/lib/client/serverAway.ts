'use client'
// The phone has a network, but the server behind it does not answer: what is on screen is the last copy. One line
// says so, and the server is asked again until it is back: soon at first, then less and less often.
import { serverReachable } from './local'

const SOON = 10_000
const LATEST = 120_000
/** one card that fails next to others that answer is no server that is away */
const SURE = 500

let away = false
let lastGood = 0
let wait = SOON
/** what came as an old copy, or not at all */
const old = new Set<string>()
let again: ReturnType<typeof setTimeout> | undefined
let sure: ReturnType<typeof setTimeout> | undefined
let retry: (paths: string[]) => void = () => {}
const subs = new Set<() => void>()

/** Who asks again: gets the paths without a new answer, and asks for the account as well to know whether the server is there. */
export const onRetry = (f: (paths: string[]) => void) => void (retry = f)
export const isAway = () => away
export const subscribeAway = (cb: () => void) => (subs.add(cb), () => void subs.delete(cb))

function show(now: boolean) {
  if (now === away) return
  away = now
  subs.forEach((f) => f())
}

function round() {
  clearTimeout(again)
  again = undefined
  // no network, or nobody looking: coming back online or to the app asks again anyway
  if (!serverReachable() || document.hidden) return
  const paths = [...old]
  old.clear() // whoever is still not answered comes back in
  retry(paths)
}

const answered = new Set<() => void>()
/** The account came back from the server, whoever asked for it. */
export const onAccount = (cb: () => void) => (answered.add(cb), () => void answered.delete(cb))

/** Every read reports here how it went. */
export function readWent(path: string, well: boolean) {
  if (well) {
    lastGood = Date.now()
    if (path === '/api/v1/me') answered.forEach((f) => f())
    old.delete(path)
    if (!old.size) {
      wait = SOON
      clearTimeout(again)
      again = undefined
    }
    return show(false)
  }
  old.add(path)
  if (!again) {
    again = setTimeout(round, wait)
    wait = Math.min(wait * 2, LATEST)
  }
  const at = Date.now()
  clearTimeout(sure)
  sure = setTimeout(() => lastGood < at && show(true), SURE)
}

/** Back online or back in the app. */
export function lookAgain() {
  if (!away && !old.size) return
  wait = SOON
  round()
}
