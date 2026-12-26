/** as many foods as the server sends as recent ones */
const FOODS = 20

// lastAt is when it was typed in, days the days around now it was eaten on: yesterday's dinner is often logged this morning
type Dated = { lastAt?: number; days?: string[] }

/**
 * Foods and recipes in one list, the last eaten first. The foods arrive in that order and end after
 * twenty: a recipe older than the last of them has no place there. A server that does not say when
 * something was eaten sends no recipes with a date either, and the foods stay as they are.
 */
export function mergeRecent<F extends Dated, R extends Dated>(foods: F[], recipes: R[]): ({ food: F; recipe?: undefined } | { recipe: R; food?: undefined })[] {
  const oldest = foods.length >= FOODS ? (foods[foods.length - 1].lastAt ?? Infinity) : 0
  const rest = recipes.filter((r) => (r.lastAt ?? 0) > oldest).sort((a, b) => b.lastAt! - a.lastAt!)
  const out: ReturnType<typeof mergeRecent<F, R>> = []
  for (const food of foods) {
    while (rest.length && food.lastAt !== undefined && rest[0].lastAt! > food.lastAt) out.push({ recipe: rest.shift()! })
    out.push({ food })
  }
  return [...out, ...rest.map((recipe) => ({ recipe }))]
}

/**
 * "Eat again" for one meal: what was last eaten at that meal first, then the rest, and what was
 * already eaten today last. Within each, the last eaten stays first.
 */
export function forMeal<X extends { food?: Dated & { last?: { mealSlot?: string } }; recipe?: Dated & { last?: { mealSlot?: string } } }>(list: X[], meal: string, today: (ms: number, days?: string[]) => boolean): X[] {
  const rank = (x: X) => {
    const f = (x.food ?? x.recipe)!
    return f.lastAt !== undefined && today(f.lastAt, f.days) ? 2 : f.last?.mealSlot === meal ? 0 : 1
  }
  return list.map((x) => ({ x, r: rank(x) })).sort((a, b) => a.r - b.r).map((a) => a.x)
}
