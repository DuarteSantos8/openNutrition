// Which of the usual meals a name means, in every language of the app. One place for it: the icon of a
// meal of one's own, its usual share of the day, and where an import from another app puts its entries.

export type MealKind = 'breakfast' | 'lunch' | 'dinner' | 'snacks'

// Simplified and Traditional (Taiwan) names. They count only as a whole: 晚餐 is dinner, 晚餐後點心 (a snack
// after dinner) is not.
const ZH: Record<string, MealKind> = {
  早餐: 'breakfast', 早饭: 'breakfast', 早飯: 'breakfast',
  午餐: 'lunch', 午饭: 'lunch', 午飯: 'lunch', 中餐: 'lunch',
  晚餐: 'dinner', 晚饭: 'dinner', 晚飯: 'dinner',
  加餐: 'snacks', 零食: 'snacks', 点心: 'snacks', 點心: 'snacks',
}

export function mealKind(name: string): MealKind | null {
  const zh = ZH[name.trim()]
  if (zh) return zh
  const w = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-_]+/g, ' ')
  // before the others, so that a "morning snack" is a snack; "Dinner & Snacks" is the dinner
  const snack = /snack|zvieri|znuni|znueni|zwischenmahlzeit|collation|gouter|\ben cas\b|spuntino|merenda|merienda|tentempie|lanche|bua phu/
  if (snack.test(w)) {
    const rest = w.split(/[&+/,]|\b(?:and|und|et|e|y)\b/).filter((x) => x.trim() && !snack.test(x))
    return (rest.length && mealKind(rest.join(' '))) || 'snacks'
  }
  if (/breakfast|fruhstuck|fruehstueck|morgen|morning|zmorge|petit dej|dejeuner du matin|colazione|desayuno|pequeno almoco|cafe da manha|\bmatin\b|mattin[ao]|bua sang/.test(w)) return 'breakfast'
  if (/lunch|mittag|zmittag|dejeuner|pranzo|almuerzo|comida|almoco|\bmidi\b|bua trua/.test(w)) return 'lunch'
  if (/dinner|supper|abend|znacht|\bdiner\b|\bcena\b|jantar|evening|\bsoir\b|souper|\bsera\b|\bnoche\b|\bnoite\b|bua toi/.test(w)) return 'dinner'
  return null
}
