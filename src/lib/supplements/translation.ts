// Reviewed supplement translations (C): a names map per row, merged without touching the English
// source name. The localized names also join search_text, so a search in that language finds them.
import { searchKey } from '@/modules/foods/text'

export type NameMap = Partial<Record<string, string>>

export interface IngredientNameParts {
  name: string
  form?: string | null
  names?: NameMap | null
  formNames?: NameMap | null
}

export function mergeNames(existing: NameMap | null | undefined, incoming: NameMap): NameMap {
  const out: NameMap = {}
  for (const source of [existing ?? {}, incoming]) {
    for (const [locale, value] of Object.entries(source)) {
      if (typeof value === 'string' && value.trim()) out[locale] = value.trim()
    }
  }
  return out
}

/** search_text with each distinct translated name appended once (cap 2000, like the Swiss names). */
export function searchTextWithNames(searchText: string, names: NameMap, cap = 2000): string {
  let text = searchText
  for (const value of new Set(Object.values(names).filter((v): v is string => !!v))) {
    const key = searchKey(value)
    if (key && !text.includes(key)) text = `${text} ${key}`.slice(0, cap)
  }
  return text
}

/**
 * The full key of a supplement: its English name and brand, the translated product names, and every
 * ingredient's name and form with their translations. Rebuilt on import so a re-import does not lose
 * any of them.
 */
export function supplementSearchText(name: string, brand: string | null | undefined, names: NameMap | null | undefined, ingredients: IngredientNameParts[], cap = 2000): string {
  const localized = [...new Set(Object.values(names ?? {}).filter((v): v is string => !!v))]
  const detail = ingredients
    .flatMap((i) => [i.name, i.form ?? '', ...Object.values(i.names ?? {}), ...Object.values(i.formNames ?? {})])
    .filter((v): v is string => !!v)
  return searchKey(name, brand, ...localized, ...detail).slice(0, cap)
}
