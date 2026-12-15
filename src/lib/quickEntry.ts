// A quick entry is a name and numbers typed for the whole portion, with no food behind it: the one kind
// of diary entry whose values are its own to change.
export function isQuickEntry(e: { foodId: string | null; recipeId?: string | null; snapshot: { source: string; defaultServingId?: string | null } }): boolean {
  return !e.foodId && !e.recipeId && e.snapshot.source === 'custom' && e.snapshot.defaultServingId === 'entry'
}
