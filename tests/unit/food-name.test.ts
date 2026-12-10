import { describe, expect, it } from 'vitest'
import { foodSourceLabel, tidyName } from '@/lib/client/foodName'

describe('tidy food names', () => {
  it('drops database filler, keeps what tells foods apart', () => {
    expect(tidyName('Chicken, broilers or fryers, breast, skinless, boneless, meat only, raw')).toBe('Chicken, breast, skinless, boneless, raw')
    expect(tidyName('Rice, white, cooked, NS as to fat added in cooking')).toBe('Rice, white, cooked')
    expect(tidyName('Butter, NFS')).toBe('Butter')
    expect(tidyName('Salmon, red (sockeye), smoked (Alaska Native)')).toBe('Salmon, red (sockeye), smoked')
    expect(tidyName('Nutella')).toBe('Nutella')
  })
})

describe('food source label', () => {
  const t = (k: string) => (k === 'source.csv' ? 'CSV import' : k === 'source.usda' ? 'USDA' : k)
  it('shows custom CSV attribution without version suffix, falling back to i18n source name', () => {
    expect(foodSourceLabel({ source: 'csv', attribution: 'Regional DB (v123)' }, t)).toBe('Regional DB')
    expect(foodSourceLabel({ source: 'csv', attribution: 'Regional DB (vegetarian)' }, t)).toBe('Regional DB (vegetarian)')
    expect(foodSourceLabel({ source: 'csv', attribution: 'Imported CSV food table' }, t)).toBe('CSV import')
    expect(foodSourceLabel({ source: 'csv', attribution: null }, t)).toBe('CSV import')
    expect(foodSourceLabel({ source: 'usda', attribution: 'USDA' }, t)).toBe('USDA')
  })
})
