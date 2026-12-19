// How long a product saved from Open Food Facts is reused before it is checked against
// Open Food Facts again. The person sets it in Settings, General (days; 0 = never).

/** Days a cached product stays fresh when the person has not chosen an interval. */
export const OFF_REFRESH_DAYS_DEFAULT = 30
/** Longest interval the setting allows. */
export const OFF_REFRESH_DAYS_MAX = 365

/** The person's refresh interval in days: absent = 30, 0 = never, guarded against odd stored values. */
export function offRefreshDays(settings: { offRefreshDays?: number } | null | undefined): number {
  const d = settings?.offRefreshDays
  if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) return OFF_REFRESH_DAYS_DEFAULT
  return Math.min(Math.round(d), OFF_REFRESH_DAYS_MAX)
}
