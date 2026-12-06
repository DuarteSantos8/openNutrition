// Smart default portion rules for countable whole foods and discrete units.
//
// Bulk foods (rice, oats, meat cuts, liquids) stay on weight/volume (100 g / 3.5 oz / 100 ml),
// while foods people naturally count (eggs, bananas, apples, slices of bread or cheese, sausage
// links, cookies) default to their best matching single-unit serving from the food's catalogue
// portions. Never invents weights: every match points to a measured Serving on the food.

import type { NutritionBasis, Serving } from './calc'

export interface PortionContext {
  name?: string | null
  category?: string | null
  source?: string | null
}

export interface PortionRule {
  /** Stable rule identifier for tests and diagnostics. */
  id: string
  /** Returns true if this serving is a valid countable candidate under this rule. */
  matchServing: (s: Serving, ctx: PortionContext) => boolean
  /** Higher score wins when multiple servings match the same rule; ties keep catalogue order. */
  scoreServing?: (s: Serving, ctx: PortionContext) => number
  /** Default quantity in the matched serving (defaults to 1). */
  defaultAmount?: number
  /** Optional stepper increment when this rule's serving is active. */
  step?: number
  /** Optional one-tap quick amounts when this rule's serving is active. */
  quickAmounts?: number[]
}

export interface PortionMatch {
  rule: PortionRule
  serving: Serving
  amount: number
}

const REFERENCE_SERVING = /\b(reference serving|racc|serving\s+nlea)\b/i
const WEIGHT_OR_VOLUME = /^\s*(?:\d+(?:[.,/]\d+)?\s*)?(?:g|grams?|kg|kilograms?|oz|ounces?|lb|lbs?|pounds?|ml|milliliters?|millilitres?|l|liters?|litres?|fl\.?\s*oz|cups?|tbsp|tablespoons?|tsp|teaspoons?|pints?|quarts?|gallons?)\b/i
const NON_SINGLE_COUNT = /^\s*(?:\d+[.,]\d+|[2-9]\d*|1\d+|0)\b/
const CUT_OR_PREP = /\b(slice[sd]?|cube[sd]?|diced|chopped|wedge[sd]?|section[sd]?|ball[sd]?|ring[sd]?|chunk[sd]?|halves|half|quarter|beaten|mashed|grated|shredded|crumbled|ground)\b/i

/**
 * True for catalogue portions that describe a generic reference, weight/volume measure, or
 * multi-item bundle rather than a single countable unit ("1 cup", "1 reference serving",
 * "1 oz", "5 tomatoes", "100 milliliter").
 */
export function isGenericCatalogueServing(s: Serving): boolean {
  const label = s.label.trim()
  if (!label) return true
  if (REFERENCE_SERVING.test(label)) return true
  if (WEIGHT_OR_VOLUME.test(label)) return true
  if (NON_SINGLE_COUNT.test(label)) return true
  return false
}

const EGG_FOOD = /\beggs?\b/i
const NON_EGG_DISH = /\b(eggplant|aubergine|egg\s*noodle|egg\s*roll|eggnog|egg\s+nog|egg\s+salad|custard|mayonnaise|mayo|pasta)\b/i
const BULK_EGG = /\b(dried|powder|powdered|frozen|liquid|pasteurized|substitute)\b/i

const WHOLE_FRUIT_UNIT = /\b(fruit|banana|apple|orange|pear|peach|nectarine|plum|kiwi|kiwifruit|avocado|lemon|lime|grapefruit|mango|fig|tangerine|clementine|mandarin|apricot|pomegranate|persimmon|passion\s+fruit|guava|papaya)\b/i
const WHOLE_FRUIT_FOOD = /\b(bananas?|apples?|oranges?|pears?|peaches?|nectarines?|plums?|kiwis?|kiwifruits?|avocados?|lemons?|limes?|grapefruits?|mangoe?s?|figs?|tangerines?|clementines?|mandarins?|apricots?|pomegranates?|persimmons?|guavas?)\b/i
const NON_WHOLE_FRUIT = /\b(juice|sauce|applesauce|puree|purée|jam|jelly|marmalade|syrup|cider|vinegar|chips?|canned|melon|cantaloupe|watermelon|honeydew|pineapple|butter|oil|pie|cake|muffin|bread|cookie|peppers?)\b/i

const BAKED_UNIT = /\b(cookie|muffin|bagel|waffle|pancake|tortilla|roll|bun|biscuit|croissant|doughnut|donut|cracker|scone|brownie|bar|pita|naan|wrap|flatbread|taco\s+shell|rice\s+cake)\b/i
const BAKED_FOOD = /\b(cookies?|muffins?|bagels?|waffles?|pancakes?|tortillas?|bread\s+rolls?|dinner\s+rolls?|buns?|biscuits?|croissants?|doughnuts?|donuts?|crackers?|scones?|brownies?|pitas?|naans?|taco\s+shells?|rice\s+cakes?|english\s+muffins?)\b/i

const DISCRETE_UNIT = /\b(link|frankfurter|hot\s*dog|patty|spear|olive|drumstick|nugget|tender|meatball|dumpling|gyoza|tamale|pupusa|taco|empanada|spring\s+roll|egg\s+roll|clove|stalk)\b/i
const DISCRETE_FOOD = /\b(frankfurters?|hot\s*dogs?|sausages?|onion\s+rings?|tamales?|pupusas?|nuggets?|meatballs?|dumplings?|patt(?:y|ies)|burgers?|tacos?|burritos?|empanadas?|falafel|croquettes?)\b/i

const WHOLE_VEG_UNIT = /\b(onion|tomato|potato|carrot|cucumber|pepper|zucchini|courgette|shallot|scallion|radish|beet|turnip|artichoke|ear|cob)\b/i
const WHOLE_VEG_FOOD = /\b(onions?|tomatoes?|potatoes?|sweet\s+potatoes?|carrots?|cucumbers?|bell\s+peppers?|zucchinis?|courgettes?|shallots?|radishes?|beets?|artichokes?)\b/i
const NON_WHOLE_VEG = /\b(canned|sauce|paste|puree|purée|crushed|diced|sliced|chopped|flour|dried|powder|soup|juice|chips?|fries|fried|ring|rings|salad|frozen|mashed|flakes)\b/i

const SIZE_WORD = /\b(extra\s+large|jumbo|large|medium|regular|small|mini|thin|thick|long)\b/i

function scoreMediumDefault(label: string): number {
  if (/\bmedium\b/i.test(label)) return 30
  if (/\bregular\b/i.test(label)) return 25
  if (!SIZE_WORD.test(label)) return 20
  if (/\blarge\b/i.test(label) && !/\bextra\s+large\b/i.test(label)) return 10
  if (/\bsmall\b/i.test(label)) return 5
  return 1
}

function isEggFood(ctx: PortionContext): boolean {
  const name = ctx.name ?? ''
  return EGG_FOOD.test(name) && !NON_EGG_DISH.test(name) && !BULK_EGG.test(name)
}

/**
 * Ordered default portion rules. Earlier rules take precedence over later ones; within a rule,
 * `scoreServing` picks the most natural size (e.g. large whole egg, medium fruit, regular slice).
 */
export const DEFAULT_PORTION_RULES: readonly PortionRule[] = [
  {
    id: 'eggs',
    defaultAmount: 1,
    step: 1,
    quickAmounts: [1, 2, 3, 4, 6],
    matchServing(s, ctx) {
      const name = ctx.name ?? ''
      if (NON_EGG_DISH.test(name)) return false
      if (CUT_OR_PREP.test(s.label)) return false
      if (/\begg\b/i.test(s.label)) return true
      return isEggFood(ctx) && /\b(whole|extra\s+large|jumbo|large|medium|small|each|piece)\b/i.test(s.label)
    },
    scoreServing(s, ctx) {
      const label = s.label
      const name = ctx.name ?? ''
      let score = 0
      if (/\begg\b/i.test(label)) score += 15
      if (/\bwhite\b/i.test(name) && /\bwhite\b/i.test(label)) score += 40
      else if (/\byolk\b/i.test(name) && /\byolk\b/i.test(label)) score += 40
      else if (/\bwhole\b/i.test(label)) score += 25
      if (/\bextra\s+large\b/i.test(label)) score += 8
      else if (/\blarge\b/i.test(label)) score += 20
      else if (/\bmedium\b/i.test(label)) score += 15
      else if (/\bsmall\b/i.test(label)) score += 5
      else if (/\bjumbo\b/i.test(label)) score += 3
      if (/\bwith\s+shell\b/i.test(label)) score -= 10
      return score
    },
  },
  {
    id: 'whole-fruit',
    defaultAmount: 1,
    matchServing(s, ctx) {
      const name = ctx.name ?? ''
      if (NON_WHOLE_FRUIT.test(name)) return false
      if (CUT_OR_PREP.test(s.label)) return false
      if (WHOLE_FRUIT_UNIT.test(s.label)) return true
      return WHOLE_FRUIT_FOOD.test(name) && /\b(each|whole|extra\s+large|large|medium|small)\b/i.test(s.label)
    },
    scoreServing(s) {
      return scoreMediumDefault(s.label) + (WHOLE_FRUIT_UNIT.test(s.label) ? 5 : 0)
    },
  },
  {
    id: 'slices',
    defaultAmount: 1,
    matchServing(s) {
      return /\bslice\b/i.test(s.label)
    },
    scoreServing(s) {
      if (/\bregular\b/i.test(s.label)) return 25
      if (!SIZE_WORD.test(s.label)) return 20
      if (/\bmedium\b/i.test(s.label)) return 15
      return 5
    },
  },
  {
    id: 'baked-countable',
    defaultAmount: 1,
    matchServing(s, ctx) {
      const name = ctx.name ?? ''
      if (/\b(package|box|bag)\b/i.test(s.label)) return false
      if (BAKED_UNIT.test(s.label)) return true
      return BAKED_FOOD.test(name) && /\b(each|piece|whole|medium|regular|small|large)\b/i.test(s.label)
    },
    scoreServing(s) {
      return scoreMediumDefault(s.label)
    },
  },
  {
    id: 'links-and-discrete',
    defaultAmount: 1,
    matchServing(s, ctx) {
      const name = ctx.name ?? ''
      if (/\b(package|box|bag|order|bunch)\b/i.test(s.label)) return false
      if (DISCRETE_UNIT.test(s.label)) return true
      return DISCRETE_FOOD.test(name) && /\b(piece|each)\b/i.test(s.label)
    },
    scoreServing(s) {
      let score = scoreMediumDefault(s.label)
      if (/\bwithout\s+skin\b/i.test(s.label)) score += 5
      return score
    },
  },
  {
    id: 'whole-vegetables',
    defaultAmount: 1,
    matchServing(s, ctx) {
      const name = ctx.name ?? ''
      if (NON_WHOLE_VEG.test(name)) return false
      if (CUT_OR_PREP.test(s.label) || /\b(bunch|head|package|bag)\b/i.test(s.label)) return false
      if (WHOLE_VEG_UNIT.test(s.label)) return true
      return WHOLE_VEG_FOOD.test(name) && /\b(each|whole|large|medium|small)\b/i.test(s.label)
    },
    scoreServing(s) {
      return scoreMediumDefault(s.label)
    },
  },
]

/**
 * Find the best matching countable portion rule for a food's servings, or null when the food
 * should stay on weight/volume.
 */
export function matchPortionRule(
  b: NutritionBasis,
  ctx: PortionContext = {},
  rules: readonly PortionRule[] = DEFAULT_PORTION_RULES,
): PortionMatch | null {
  const candidates = (b.servings ?? []).filter((s) => s.quantity > 0 && !isGenericCatalogueServing(s))
  if (!candidates.length) return null
  for (const rule of rules) {
    const matched = candidates.filter((s) => rule.matchServing(s, ctx))
    if (!matched.length) continue
    let best = matched[0]
    let bestScore = rule.scoreServing ? rule.scoreServing(best, ctx) : 0
    for (let i = 1; i < matched.length; i++) {
      const score = rule.scoreServing ? rule.scoreServing(matched[i], ctx) : 0
      if (score > bestScore) {
        best = matched[i]
        bestScore = score
      }
    }
    return { rule, serving: best, amount: rule.defaultAmount ?? 1 }
  }
  return null
}

/** Find the portion rule (if any) governing a specific active `serving:<id>` unit. */
export function ruleForServingUnit(
  b: NutritionBasis,
  unit: string,
  ctx: PortionContext = {},
  rules: readonly PortionRule[] = DEFAULT_PORTION_RULES,
): PortionRule | null {
  if (!unit.startsWith('serving:')) return null
  const id = unit.slice(8)
  const serving = (b.servings ?? []).find((s) => s.id === id)
  if (!serving || isGenericCatalogueServing(serving)) return null
  for (const rule of rules) {
    if (rule.matchServing(serving, ctx)) return rule
  }
  return null
}
