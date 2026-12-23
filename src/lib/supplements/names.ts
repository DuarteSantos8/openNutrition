// Display names for supplement rows. The resolver is the one place the screens read: a name
// stored on the row (C, once it exists), else the common dictionary (B), else the English source.
// B translates ingredient, nutrient and known product names; an unknown product stays the source.
import { localName } from '@/i18n/locales'

/** Lowercase, strip accents, punctuation and a parenthetical form, keep Han: the dictionary key. */
const nameKey = (s: string) => s.replace(/\([^)]*\)/g, ' ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9㐀-鿿]+/g, ' ').trim()

const HANS: Record<string, string> = {
  // protein sources (the wording issue #80 asks for: 分离乳清蛋白粉, not a generic 乳清蛋白)
  'Whey Protein Isolate': '分离乳清蛋白粉',
  'Whey Protein': '乳清蛋白',
  Whey: '乳清',
  'Micellar Casein': '胶束酪蛋白粉',
  Casein: '酪蛋白',
  'Soy Protein Isolate': '大豆分离蛋白粉',
  'Soy Protein': '大豆蛋白',
  'Yeast Protein': '酵母蛋白粉',
  'Pea Protein': '豌豆蛋白粉',
  'Brown Rice Protein': '糙米蛋白粉',
  'Plant Protein Blend': '植物蛋白混合',
  'Plant Protein': '植物蛋白',
  Protein: '蛋白质',
  'Total Protein': '总蛋白质',
  // common supplements
  Creatine: '肌酸',
  'Creatine Monohydrate': '一水肌酸',
  'Fish Oil': '鱼油',
  'Fish Oil concentrate': '浓缩鱼油',
  Caffeine: '咖啡因',
  Collagen: '胶原蛋白',
  // vitamins and minerals
  'Vitamin A': '维生素 A',
  'Vitamin B1': '维生素 B1',
  'Vitamin B2': '维生素 B2',
  'Vitamin B3': '烟酸',
  'Vitamin B6': '维生素 B6',
  'Vitamin B12': '维生素 B12',
  'Vitamin C': '维生素 C',
  'Vitamin D': '维生素 D',
  'Vitamin D3': '维生素 D3',
  'Vitamin E': '维生素 E',
  'Vitamin K': '维生素 K',
  Calcium: '钙',
  Magnesium: '镁',
  Zinc: '锌',
  Iron: '铁',
  Potassium: '钾',
  Sodium: '钠',
  Selenium: '硒',
  Iodine: '碘',
  Phosphorus: '磷',
  Copper: '铜',
  Manganese: '锰',
  Chromium: '铬',
  // compounds and common excipients
  'Ascorbic Acid': '抗坏血酸',
  'Calcium Carbonate': '碳酸钙',
  'Magnesium Citrate': '柠檬酸镁',
  'Magnesium Oxide': '氧化镁',
  'Magnesium Glycinate': '甘氨酸镁',
  'Zinc Picolinate': '吡啶甲酸锌',
  'Zinc Oxide': '氧化锌',
  Gelatin: '明胶',
  Glycerin: '甘油',
  'Vegetable Glycerin': '植物甘油',
  'Soybean Oil': '大豆油',
  'Corn Oil': '玉米油',
  'Coconut Oil': '椰子油',
  Cellulose: '纤维素',
  'Vegetable Cellulose': '植物纤维素',
  'Magnesium Stearate': '硬脂酸镁',
  'Stearic Acid': '硬脂酸',
  Silica: '二氧化硅',
  'Titanium Dioxide': '二氧化钛',
  Sucralose: '三氯蔗糖',
  'Acesulfame Potassium': '安赛蜜',
  Salt: '盐',
  Water: '水',
  // nutrition-fact rows and the names the label rows actually use
  Calories: '能量',
  'Total Fat': '总脂肪',
  'Saturated Fat': '饱和脂肪',
  'Trans Fat': '反式脂肪',
  Cholesterol: '胆固醇',
  'Total Carbohydrates': '总碳水化合物',
  'Total Sugars': '总糖',
  'Added Sugars': '添加糖',
  'Dietary Fiber': '膳食纤维',
  Thiamine: '维生素 B1',
  Riboflavin: '维生素 B2',
  Niacin: '烟酸',
  Niacinamide: '烟酰胺',
  'Folic Acid': '叶酸',
  Biotin: '生物素',
  'Pantothenic Acid': '泛酸',
  'Pyridoxine Hydrochloride': '维生素 B6',
  Cyanocobalamin: '维生素 B12',
  Cholecalciferol: '维生素 D3',
  'D-Alpha-Tocopheryl Acetate': '维生素 E',
  'Retinyl Acetate': '维生素 A',
  Phytonadione: '维生素 K',
  'Beta-Carotene': 'β-胡萝卜素',
  Molybdenum: '钼',
  'Magnesium Bisglycinate': '双甘氨酸镁',
  'Zinc Gluconate': '葡萄糖酸锌',
  'Calcium Citrate': '柠檬酸钙',
  'Potassium Citrate': '柠檬酸钾',
  'Sodium Chloride': '氯化钠',
  'Potassium Chloride': '氯化钾',
  'Magnesium Chloride': '氯化镁',
  'Magnesium Carbonate': '碳酸镁',
  'Ferrous Bisglycinate': '双甘氨酸亚铁',
  'Ferrous Sulfate': '硫酸亚铁',
  'Ferrous Fumarate': '富马酸亚铁',
  'Creatine Hydrochloride': '盐酸肌酸',
  'Vegetable Magnesium Stearate': '植物硬脂酸镁',
  Hypromellose: '羟丙甲纤维素',
  'Xanthan Gum': '黄原胶',
  'Caramel color': '焦糖色',
  'Natural flavor': '天然香料',
  Flavoring: '调味剂',
  'Stevia extract': '甜菊提取物',
  'Monk Fruit extract': '罗汉果提取物',
}

/** Traditional Chinese where it differs from Simplified; identical words stay as they are. */
const HANT: Record<string, string> = {
  'Whey Protein Isolate': '分離乳清蛋白粉',
  'Micellar Casein': '膠束酪蛋白粉',
  'Soy Protein Isolate': '大豆分離蛋白粉',
  Protein: '蛋白質',
  'Total Protein': '總蛋白質',
  'Fish Oil': '魚油',
  'Fish Oil concentrate': '濃縮魚油',
  Collagen: '膠原蛋白',
  'Vitamin A': '維生素 A',
  'Vitamin B1': '維生素 B1',
  'Vitamin B2': '維生素 B2',
  'Vitamin B3': '菸鹼酸',
  'Vitamin B6': '維生素 B6',
  'Vitamin B12': '維生素 B12',
  'Vitamin C': '維生素 C',
  'Vitamin D': '維生素 D',
  'Vitamin D3': '維生素 D3',
  'Vitamin E': '維生素 E',
  'Vitamin K': '維生素 K',
  Calcium: '鈣',
  Magnesium: '鎂',
  Zinc: '鋅',
  Iron: '鐵',
  Potassium: '鉀',
  Sodium: '鈉',
  Copper: '銅',
  Manganese: '錳',
  Chromium: '鉻',
  'Ascorbic Acid': '抗壞血酸',
  'Calcium Carbonate': '碳酸鈣',
  'Magnesium Citrate': '檸檬酸鎂',
  'Magnesium Oxide': '氧化鎂',
  'Magnesium Glycinate': '甘胺酸鎂',
  'Zinc Picolinate': '吡啶甲酸鋅',
  'Zinc Oxide': '氧化鋅',
  Gelatin: '明膠',
  Cellulose: '纖維素',
  'Vegetable Cellulose': '植物纖維素',
  'Magnesium Stearate': '硬脂酸鎂',
  Silica: '二氧化矽',
  'Titanium Dioxide': '二氧化鈦',
  'Acesulfame Potassium': '醋磺內酯鉀',
  Salt: '鹽',
  Calories: '熱量',
  'Total Fat': '總脂肪',
  'Saturated Fat': '飽和脂肪',
  Cholesterol: '膽固醇',
  'Total Carbohydrates': '總碳水化合物',
  'Total Sugars': '總糖',
  'Dietary Fiber': '膳食纖維',
  Thiamine: '維生素 B1',
  Riboflavin: '維生素 B2',
  Niacin: '菸鹼酸',
  Niacinamide: '菸鹼醯胺',
  'Folic Acid': '葉酸',
  'Pyridoxine Hydrochloride': '維生素 B6',
  Cyanocobalamin: '維生素 B12',
  Cholecalciferol: '維生素 D3',
  'D-Alpha-Tocopheryl Acetate': '維生素 E',
  'Retinyl Acetate': '維生素 A',
  Phytonadione: '維生素 K',
  'Beta-Carotene': 'β-胡蘿蔔素',
  Molybdenum: '鉬',
  'Magnesium Bisglycinate': '雙甘胺酸鎂',
  'Zinc Gluconate': '葡萄糖酸鋅',
  'Calcium Citrate': '檸檬酸鈣',
  'Potassium Citrate': '檸檬酸鉀',
  'Sodium Chloride': '氯化鈉',
  'Potassium Chloride': '氯化鉀',
  'Magnesium Chloride': '氯化鎂',
  'Magnesium Carbonate': '碳酸鎂',
  'Ferrous Bisglycinate': '雙甘胺酸亞鐵',
  'Ferrous Sulfate': '硫酸亞鐵',
  'Ferrous Fumarate': '富馬酸亞鐵',
  'Creatine Hydrochloride': '鹽酸肌酸',
  'Vegetable Magnesium Stearate': '植物硬脂酸鎂',
  Hypromellose: '羥丙甲纖維素',
  'Xanthan Gum': '黃原膠',
  Flavoring: '調味劑',
  'Monk Fruit extract': '羅漢果提取物',
}

/** Parenthetical qualifiers worth translating; an unknown qualifier stays in the source language. */
const QUALIFIERS_HANS: Record<string, string> = {
  'trimagnesium dicitrate, anhydrous': '二柠檬酸三镁，无水',
  'trimagnesium dicitrate': '二柠檬酸三镁',
  anhydrous: '无水',
  monohydrate: '一水合物',
  dihydrate: '二水合物',
  tetrahydrate: '四水合物',
  hexahydrate: '六水合物',
  heptahydrate: '七水合物',
  hydrochloride: '盐酸盐',
  salt: '盐',
}
const QUALIFIERS_HANT: Record<string, string> = {
  'trimagnesium dicitrate, anhydrous': '二檸檬酸三鎂，無水',
  'trimagnesium dicitrate': '二檸檬酸三鎂',
  anhydrous: '無水',
  monohydrate: '一水合物',
  dihydrate: '二水合物',
  tetrahydrate: '四水合物',
  hexahydrate: '六水合物',
  heptahydrate: '七水合物',
  hydrochloride: '鹽酸鹽',
  salt: '鹽',
}

const normalize = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [nameKey(k), v]))
const ZH_HANS = normalize(HANS)
const ZH_HANT = { ...ZH_HANS, ...normalize(HANT) }
const isHant = (locale: string) => /^zh-(hant|tw|hk|mo)(-|$)/i.test(locale)
const isZh = (locale: string) => /^zh(-|$)/i.test(locale)
const normalizedQualifier = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
/** Own keys only: a name such as "constructor" or "__proto__" is not in the dictionary. */
const own = (dict: Record<string, string>, key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined

function ingredientDict(locale: string): Record<string, string> {
  if (isHant(locale)) return ZH_HANT
  if (isZh(locale)) return ZH_HANS
  return {}
}

function qualifierDict(locale: string): Record<string, string> {
  if (isHant(locale)) return QUALIFIERS_HANT
  if (isZh(locale)) return QUALIFIERS_HANS
  return {}
}

/** Translate "(trimagnesium dicitrate, anhydrous)" and "(as magnesium citrate)"; keep what we do not know. */
function localizedParentheticals(name: string, locale: string): string {
  const groups = [...name.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim())
  if (!groups.length) return ''
  const qualifiers = qualifierDict(locale)
  const words = groups.map((inner) => {
    const key = normalizedQualifier(inner)
    const as = /^as (.+)$/.exec(key)
    if (as) {
      const base = own(ingredientDict(locale), nameKey(as[1]))
      return base ? `以${base}形式` : inner
    }
    return own(qualifiers, key) ?? inner
  })
  // ingredientDict() is non-empty only for Chinese locales, so this path always uses Chinese
  // punctuation; the non-Chinese variant was unreachable.
  return `（${words.join('；')}）`
}

/** The ingredient name to show: a stored name (C), else the dictionary (B), else the source. */
export function ingredientName(i: { name: string; names?: Partial<Record<string, string>> | null }, locale: string): string {
  const stored = localName(i.names, locale)
  if (stored) return stored
  const translated = own(ingredientDict(locale), nameKey(i.name))
  if (!translated) return i.name
  // the dictionary key drops the qualifier so it can find the base name; translate the qualifier too
  return translated + localizedParentheticals(i.name, locale)
}

/** Split comma-separated names without splitting qualifiers nested in parentheses. */
function splitFormParts(form: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < form.length; i++) {
    if (form[i] === '(') depth++
    else if (form[i] === ')') depth = Math.max(0, depth - 1)
    else if (form[i] === ',' && depth === 0) {
      parts.push(form.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(form.slice(start).trim())
  return parts.filter(Boolean)
}

/** The form to show: a stored form name (C) for the whole string, else each comma-joined part translated (B). */
export function formName(form: string, formNames: Partial<Record<string, string>> | null | undefined, locale: string): string {
  const stored = localName(formNames, locale)
  if (stored) return stored
  const parts = splitFormParts(form)
  return parts.map((part) => ingredientName({ name: part, names: formNames }, locale)).join(isZh(locale) ? '、' : ', ')
}

/** The product name to show: a stored name (C), else the common dictionary (B), else the source. */
export function supplementName(s: { name: string; names?: Partial<Record<string, string>> | null }, locale: string): string {
  const stored = localName(s.names, locale)
  if (stored) return stored
  const translated = own(ingredientDict(locale), nameKey(s.name))
  if (!translated) return s.name
  // the dictionary key drops the qualifier so it can find the base name; keep an unknown one visible
  return translated + localizedParentheticals(s.name, locale)
}
