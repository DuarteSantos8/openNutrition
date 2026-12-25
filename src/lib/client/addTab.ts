// Add food starts at Recent. Only on the way back from making a recipe it is still where it was left.
const KEY = 'on.addTab'
const here = () => window.location.pathname + window.location.search

export const keepTab = (tab: string) => sessionStorage.setItem(KEY, JSON.stringify([here(), tab]))
export const forgetTab = () => sessionStorage.removeItem(KEY)
export function tabKept(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const [at, tab] = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as [string?, string?]
    return tab && at === here() ? tab : null
  } catch {
    return null
  }
}
