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
  const t = (k: string) => (k === 'source.sqlite' ? 'Custom SQL' : k === 'source.usda' ? 'USDA' : k)
  it('shows custom SQLite attribution without version suffix, falling back to i18n source name', () => {
    expect(foodSourceLabel({ source: 'sqlite', attribution: 'Local DB (v123)' }, t)).toBe('Local DB')
    expect(foodSourceLabel({ source: 'sqlite', attribution: 'Custom SQLite food database (v123)' }, t)).toBe('Custom SQL')
    expect(foodSourceLabel({ source: 'sqlite', attribution: null }, t)).toBe('Custom SQL')
    expect(foodSourceLabel({ source: 'usda', attribution: 'USDA' }, t)).toBe('USDA')
  })
})
