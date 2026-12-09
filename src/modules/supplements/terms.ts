// Chinese supplement words -> the English words DSLD and the catalogue use. The food table in
// ../foods/terms.ts has the same shape; supplements need their own so a protein source keeps its
// own word (乳清蛋白粉 is whey, not a generic protein) and so supplement words never leak into
// food search. Both scripts are keys: a word both scripts write the same way appears once.

const ZH: Record<string, string[]> = {
  // protein sources, longest word first when the lookup runs
  乳清蛋白粉: ['whey'], 乳清蛋白: ['whey'], 乳清: ['whey'],
  酪蛋白粉: ['casein'], 酪蛋白: ['casein'],
  植物蛋白粉: ['plant protein'], 植物蛋白: ['plant protein'],
  豌豆蛋白粉: ['pea protein'], 豌豆蛋白: ['pea protein'],
  大豆蛋白粉: ['soy protein'], 大豆蛋白: ['soy protein'], 大豆: ['soy'],
  酵母蛋白粉: ['yeast protein'], 酵母蛋白: ['yeast protein'],
  糙米蛋白粉: ['brown rice protein'], 糙米蛋白: ['brown rice protein'],
  // isolate/concentrate are written as one word in Chinese: without these keys 大豆分离蛋白
  // would split into 大豆 (soy) and 蛋白 (protein) and match every protein product
  大豆分离蛋白: ['soy protein isolate'], 分离大豆蛋白: ['soy protein isolate'], 大豆浓缩蛋白: ['soy protein concentrate'],
  分離大豆蛋白: ['soy protein isolate'], 大豆分離蛋白: ['soy protein isolate'], 大豆濃縮蛋白: ['soy protein concentrate'],
  乳清分离蛋白: ['whey protein isolate'], 分离乳清蛋白: ['whey protein isolate'], 乳清浓缩蛋白: ['whey protein concentrate'], 浓缩乳清蛋白: ['whey protein concentrate'],
  分離乳清蛋白: ['whey protein isolate'], 乳清分離蛋白: ['whey protein isolate'], 濃縮乳清蛋白: ['whey protein concentrate'], 乳清濃縮蛋白: ['whey protein concentrate'],
  豌豆分离蛋白: ['pea protein isolate'], 分离豌豆蛋白: ['pea protein isolate'], 豌豆浓缩蛋白: ['pea protein concentrate'], 浓缩豌豆蛋白: ['pea protein concentrate'],
  分離豌豆蛋白: ['pea protein isolate'], 豌豆分離蛋白: ['pea protein isolate'], 濃縮豌豆蛋白: ['pea protein concentrate'], 豌豆濃縮蛋白: ['pea protein concentrate'],
  蛋白粉: ['protein'], 蛋白: ['protein'],
  // common supplements
  肌酸: ['creatine'], 一水肌酸: ['creatine monohydrate'],
  鱼油: ['fish oil'], 魚油: ['fish oil'],
  咖啡因: ['caffeine'],
  电解质: ['electrolyte'], 電解質: ['electrolyte'],
  益生菌: ['probiotic'],
  胶原蛋白: ['collagen'], 膠原蛋白: ['collagen'],
  // vitamins and minerals
  维生素: ['vitamin'], 維生素: ['vitamin'],
  // the Latin qualifier is part of the word: searchKey lowercases it, so the keys do too
  维生素a: ['vitamin a'], 维生素b1: ['vitamin b1'], 维生素b2: ['vitamin b2'], 维生素b3: ['vitamin b3'],
  维生素b6: ['vitamin b6'], 维生素b12: ['vitamin b12'], 维生素c: ['vitamin c'], 维生素d: ['vitamin d'],
  维生素d3: ['vitamin d3'], 维生素e: ['vitamin e'], 维生素k: ['vitamin k'],
  維生素a: ['vitamin a'], 維生素b1: ['vitamin b1'], 維生素b2: ['vitamin b2'], 維生素b3: ['vitamin b3'],
  維生素b6: ['vitamin b6'], 維生素b12: ['vitamin b12'], 維生素c: ['vitamin c'], 維生素d: ['vitamin d'],
  維生素d3: ['vitamin d3'], 維生素e: ['vitamin e'], 維生素k: ['vitamin k'],
  钙: ['calcium'], 鈣: ['calcium'],
  镁: ['magnesium'], 鎂: ['magnesium'],
  锌: ['zinc'], 鋅: ['zinc'],
  铁: ['iron'], 鐵: ['iron'],
  钾: ['potassium'], 鉀: ['potassium'],
  钠: ['sodium'], 鈉: ['sodium'],
  铜: ['copper'], 銅: ['copper'],
  锰: ['manganese'], 錳: ['manganese'],
  铬: ['chromium'], 鉻: ['chromium'], 钼: ['molybdenum'], 鉬: ['molybdenum'],
  硒: ['selenium'], 碘: ['iodine'], 磷: ['phosphorus'],
  // the names the label rows and the display dictionary use
  硫胺素: ['thiamine'], 核黄素: ['riboflavin'], 核黃素: ['riboflavin'],
  烟酸: ['niacin'], 菸鹼酸: ['niacin'], 烟酰胺: ['niacinamide'], 菸鹼醯胺: ['niacinamide'],
  叶酸: ['folic acid'], 葉酸: ['folic acid'], 生物素: ['biotin'], 泛酸: ['pantothenic acid'],
  矿物质: ['minerals'], 礦物質: ['minerals'],
}

/** Longest Chinese word in ZH, in characters: the most a run is worth looking at in one step. */
const ZH_MAX = Object.keys(ZH).reduce((n, k) => Math.max(n, k.length), 2)
const HAN = /[々㐀-䶿一-鿿豈-﫿]/

/**
 * English alternatives for one run of Han characters, longest word first: "乳清蛋白粉和肌酸"
 * matches 乳清蛋白粉, skips 和, then 肌酸. No match at all returns nothing, and the search keeps
 * the run itself.
 */
function chineseFor(run: string): string[] {
  const out = new Set<string>()
  for (let i = 0; i < run.length; ) {
    let word = ''
    for (let n = Math.min(ZH_MAX, run.length - i); n >= 2; n--) {
      const candidate = run.slice(i, i + n)
      if (ZH[candidate]) {
        word = candidate
        break
      }
    }
    if (!word) {
      if (ZH[run[i]]) word = run[i] as string
      else {
        i += 1
        continue
      }
    }
    for (const en of ZH[word]) out.add(en)
    i += word.length
  }
  return [...out]
}

/** The English alternatives for one supplement search word, or none. Only Chinese locales expand. */
export function supplementEnglishFor(token: string, locale?: string): string[] {
  if (!locale || !/^zh(-|$)/i.test(locale) || !HAN.test(token)) return []
  return chineseFor(token)
}
