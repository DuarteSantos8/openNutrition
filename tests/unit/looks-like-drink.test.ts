import { describe, expect, it } from 'vitest'
import { looksLikeDrink } from '@/modules/diary/service'

// What counts toward the water goal when the catalogue only knows a drink by weight: told by its name, in
// every language of the app, and never by what a dish was cooked with.
describe('looksLikeDrink', () => {
  it.each([
    'Milk, whole', 'Ice Tea Peach', 'Tea, hot, with milk', 'Beverages, tea, green, brewed', 'Babyfood, juice, apple', 'SILK Plain, soymilk', 'Buttermilk', 'Orange juice, 100%', 'Hot chocolate / cocoa, ready to drink', 'Yogurt drink', 'Fruit punch',
    'Vollmilch, UHT', 'Magermilch', 'Orangensaft', 'Mineralwasser Henniez', 'Milchkaffee, ungezuckert', 'Kräutertee', 'Grüner Tee', 'Hafergetränk, nature', 'Heiße Schokolade', 'Apfelschorle', 'Kaffee mit Milch',
    'Eau minérale', 'Jus d’orange', 'Thé vert', 'Café au lait', 'Lait, demi-écrémé 1.5 % mg, UHT', 'Boisson à l’avoine',
    'Tè verde', 'Latte (media)', 'Acqua minerale', 'Bevanda di soia', 'Caffè, nero', 'Té verde', 'Leche entera', 'Zumo de naranja', 'Chá verde', 'Sumo de laranja',
    'Sữa tươi', 'Trà xanh', 'Nước ép cam', 'Cà phê đen', 'Haferdrink', 'Energydrink', 'Trinkjoghurt', 'Kakao mit Milch', 'Eistee', 'Pfefferminztee', 'Sirop à l’eau', 'Babeurre', 'Limonata con aromi', 'Batido de fresa', 'Nước chanh', 'Sinh tố bơ', '全脂鮮乳', '豆奶', '绿茶（无糖）', '绿茶 500ml', '可口可乐', '橙汁',
    '牛奶', '绿茶', '矿泉水', '奶茶', '橙汁饮料',
  ])('%s is a drink', (name) => expect(looksLikeDrink(name, '')).toBe(true))

  it.each([
    'Yogurt, plain, whole milk', 'Cheese, ricotta, part skim milk', 'Soup, tomato, canned, prepared with equal volume water', 'Cereals, oats, instant, prepared with water', 'Apricots, canned, water pack', 'Tuna in water', 'Potato, mashed, from fresh, made with milk', 'Pork, cured, ham and water product, slice', 'Watermelon, raw', 'Coffee creamer, liquid', 'Fish, bass, fresh water',
    'Griessbrei, zubereitet (mit Vollmilch, ohne Zugabe von Zucker)', 'Thon im Wasser, abgetropft', 'Milchreis', 'Joghurt, nature', 'Kalb, Milken, roh', 'Kondensmilch, ungezuckert', 'Bratensaft',
    'Riz au lait', 'Thon à l’eau', 'Yaourt au lait entier', 'Riso al latte', 'Tonno in acqua', 'Arroz con leche', 'Atún en agua', 'Arroz com leite', 'Poire, cuite, égouttée (sans adjonction de sucre)', 'Potée au millet, cuite', 'Potée à l’orge, cuite', 'Carotte sautée', 'Poitrine de dinde sautée', 'Soupe veloutée', '可乐鸡翅', '牛奶布丁', '牛奶燕麦粥', '咖啡果冻', '糖水',
    'Sữa chua', 'Nước mắm', 'The best bread',
  ])('%s is no drink', (name) => expect(looksLikeDrink(name, '')).toBe(false))

  it('a volume on the portion counts for a name nobody knows, not for soup or yogurt', () => {
    expect(looksLikeDrink('Zisch Himbeer', '500 ml')).toBe(true)
    expect(looksLikeDrink('Yogurt, vanilla', '1 cup (8 fl oz)')).toBe(false)
  })
})
