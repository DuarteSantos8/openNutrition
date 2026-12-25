// Which cards Today shows and in which order (Settings, Look & Today). Stored per account in
// settings.today = { order, hidden }; nothing stored means today's order as it always was.
// The rules (unknown ids ignored, new cards at their default place) are in lib/cardLayout.ts.
import { makeLayout, type LayoutConf } from './cardLayout'

/** every block of Today that can be moved, in the default order. What fits comes after the meals: it appears with
 *  the first food of the day, and above them it pushed what was just logged off the screen */
export const TODAY_CARDS = ['week', 'overview', 'drinks', 'fasting', 'meals', 'fits', 'supplements', 'note'] as const
export type TodayCard = (typeof TODAY_CARDS)[number]
/** cards that can be moved but never switched off: without them Today is not Today */
export const TODAY_ALWAYS: readonly TodayCard[] = ['overview', 'meals']
/** things on Today that can be switched off but have no place of their own in the order: the openGym
 *  chips in the header row, the protein-meals dots inside the overview card, and the "usually with"
 *  suggestions under a meal */
export const TODAY_EXTRAS = ['training', 'pmeals', 'companions'] as const
export type TodayExtra = (typeof TODAY_EXTRAS)[number]
export type TodayId = TodayCard | TodayExtra
export type TodayConf = LayoutConf & { v?: number }

/** Switching off one card saves the whole order. An order saved while "what fits" stood above the meals, and never
 *  changed, is therefore no choice: it follows the new default. `v` marks what was saved since. */
const BEFORE = 'week overview fits drinks fasting meals supplements note'
const V = 2
const now = (conf?: Partial<TodayConf> | null) => (conf && !conf.v && Array.isArray(conf.order) && conf.order.join(' ') === BEFORE ? { ...conf, order: [] } : conf)

const L = makeLayout<TodayCard, TodayExtra>(TODAY_CARDS, TODAY_ALWAYS, TODAY_EXTRAS)

export const todayOrder = (conf?: Partial<TodayConf> | null) => L.order(now(conf))
export const todayHidden = L.hidden
export const todayVisible = (conf?: Partial<TodayConf> | null) => L.visible(now(conf))
export const moveCard = L.move
export const cleanToday = (conf?: Partial<TodayConf> | null): TodayConf => ({ ...L.clean(now(conf)), v: V })
export const isDefaultToday = (conf?: Partial<TodayConf> | null) => L.isDefault(now(conf))
