import { describe, expect, it } from 'vitest'
import { GROUP_ORDER, groupOf, groupParts } from '@/lib/foodGroups'
import { CAT_KEY } from '@/lib/client/categories'

describe('food groups', () => {
  it.each([
    ['Milch und Milchprodukte/Hartkäse', 'Dairy and Egg Products'],
    ['Eier', 'Dairy and Egg Products'],
    ['Milch und Milchprodukte/Milch- und Joghurtgetränke;Alkoholfreie Getränke/Kaffee', 'Dairy and Egg Products'],
    ['Gemüse/Pilze', 'Vegetables and Vegetable Products'],
    ['Gemüse/Kräuter', 'Spices and Herbs'],
    ['Getreideprodukte, Hülsenfrüchte und Kartoffeln/Kartoffeln und andere stärkereiche Knollen', 'Vegetables and Vegetable Products'],
    ['Getreideprodukte, Hülsenfrüchte und Kartoffeln/Hülsenfrüchte', 'Legumes and Legume Products'],
    ['Getreideprodukte, Hülsenfrüchte und Kartoffeln/Reis', 'Cereal Grains and Pasta'],
    ['Brote, Flocken und Frühstückscerealien/Müeslimischungen und Frühstückscerealien', 'Breakfast Cereals'],
    ['Brote, Flocken und Frühstückscerealien/Brote und Brotwaren', 'Baked Products'],
    ['Fleisch und Innereien/Kalb', 'Lamb, Veal, and Game Products'],
    ['Fleisch und Innereien', 'Lamb, Veal, and Game Products'],
    ['Fleisch- und Wurstwaren/Rohwurstware', 'Sausages and Luncheon Meats'],
    ['Pflanzliche Proteinlieferanten und Alternativen zu tierischen Produkten/Pflanzliche Getränke', 'Beverages'],
    ['Pflanzliche Proteinlieferanten und Alternativen zu tierischen Produkten/Pflanzliche Proteinlieferanten', 'Legumes and Legume Products'],
    ['Gerichte/Eintöpfe und Suppen', 'Soups, Sauces, and Gravies'],
    ['Fast Foods', 'Restaurant Foods'],
  ])('%s belongs to %s', (from, to) => expect(groupOf(from)).toBe(to))

  it('leaves out what has no group', () => {
    expect(groupOf('hazelnut spreads')).toBeNull()
    expect(groupParts('hazelnut spreads')).toBeNull()
  })

  it('every group has a name in the languages of the app', () => {
    for (const g of GROUP_ORDER) expect(CAT_KEY[g], g).toBeTruthy()
  })
})
