import { describe, expect, it } from 'vitest'
import { CsvError, csvTableId, parseCsvText, type CsvDataset } from '@/modules/sources/csv'

const ds: CsvDataset = { id: 'test', name: 'Test Table', license: 'CC-BY-4.0', attribution: '', per: 'g' }

describe('CSV text for the in-app import', () => {
  it('reads rows, skips rows without a name or numbers and lists the columns used', () => {
    const r = parseCsvText('Name,kcal,Protein\nIdli,132,4.5\n,10,1\nIdly,abc,\n', ds)
    expect(r.foods).toHaveLength(1)
    expect(r.foods[0]).toMatchObject({ name: 'Idli', source: 'csv', sourceId: 'test:idli', license: 'CC-BY-4.0' })
    expect(r.foods[0].nutrients).toEqual({ energy: 132, protein: 4.5 })
    expect(r.skipped).toBe(2)
    expect(r.columns).toEqual(['name', 'energy', 'protein'])
  })

  it('says why a file cannot be read', () => {
    try {
      parseCsvText('', ds)
      throw new Error('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(CsvError)
      expect((e as CsvError).code).toBe('csv_empty')
    }
    try {
      parseCsvText('kcal,Protein\n10,2\n', ds)
      throw new Error('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(CsvError)
      expect((e as CsvError).code).toBe('csv_no_name')
    }
  })

  it('keeps a line break that sits inside a quoted field', () => {
    const r = parseCsvText('name,kcal\n"Rice\ncooked",130\n', ds)
    expect(r.foods).toHaveLength(1)
    expect(r.foods[0].name).toBe('Rice\ncooked')
    expect(r.foods[0].nutrients.energy).toBe(130)
  })

  it('makes a stable, valid table id from any table name', () => {
    const latin = csvTableId('Indian Food Composition Tables 2017')
    expect(latin).toMatch(/^[a-z0-9-]{1,24}$/)
    // the command-line importer's old default for this name, so existing tables re-import in place
    expect(latin).toBe('indian-food-composition-')
    expect(csvTableId('Indian Food Composition Tables 2017')).toBe(latin)
    const zh1 = csvTableId('中国食物成分表')
    const zh2 = csvTableId('台湾食品营养资料库')
    expect(zh1).toMatch(/^[a-z0-9-]{1,24}$/)
    expect(zh2).toMatch(/^[a-z0-9-]{1,24}$/)
    expect(zh1).not.toBe(zh2)
    expect(csvTableId('中国食物成分表')).toBe(zh1)
  })
})
