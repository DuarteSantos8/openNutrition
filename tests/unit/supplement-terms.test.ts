// Chinese supplement words read into the English words the catalogue and DSLD use. The food table
// has the same shape; supplements need their own so 乳清蛋白粉 is whey, not a generic protein.
import { describe, expect, it } from 'vitest'
import { supplementEnglishFor } from '@/modules/supplements/terms'

describe('Chinese supplement terms', () => {
  it('turns a protein source into its own English word, not a generic one', () => {
    expect(supplementEnglishFor('乳清蛋白粉', 'zh-Hans')).toEqual(['whey'])
    expect(supplementEnglishFor('乳清蛋白粉', 'zh-Hans')).not.toContain('protein')
    expect(supplementEnglishFor('酪蛋白粉', 'zh-Hans')).toEqual(['casein'])
    expect(supplementEnglishFor('植物蛋白粉', 'zh-Hans')).toEqual(['plant protein'])
    expect(supplementEnglishFor('豌豆蛋白粉', 'zh-Hans')).toEqual(['pea protein'])
    expect(supplementEnglishFor('大豆蛋白粉', 'zh-Hans')).toEqual(['soy protein'])
    expect(supplementEnglishFor('酵母蛋白粉', 'zh-Hans')).toEqual(['yeast protein'])
  })

  it('keeps a bare 蛋白粉 generic, and matches the longest word first', () => {
    expect(supplementEnglishFor('蛋白粉', 'zh-Hans')).toEqual(['protein'])
    expect(supplementEnglishFor('乳清蛋白粉和肌酸', 'zh-Hans')).toEqual(['whey', 'creatine'])
  })

  it('reads Traditional Chinese too', () => {
    expect(supplementEnglishFor('魚油', 'zh-Hant')).toEqual(['fish oil'])
    expect(supplementEnglishFor('維生素', 'zh-Hant')).toEqual(['vitamin'])
  })

  it('keeps isolate and concentrate apart instead of splitting into a source plus protein', () => {
    expect(supplementEnglishFor('大豆分离蛋白', 'zh-Hans')).toEqual(['soy protein isolate'])
    expect(supplementEnglishFor('分离乳清蛋白', 'zh-Hans')).toEqual(['whey protein isolate'])
    expect(supplementEnglishFor('大豆分离蛋白', 'zh-Hans')).not.toContain('protein')
  })

  it('reads the Traditional isolate and concentrate words', () => {
    expect(supplementEnglishFor('分離大豆蛋白', 'zh-Hant')).toEqual(['soy protein isolate'])
    expect(supplementEnglishFor('分離乳清蛋白', 'zh-Hant')).toEqual(['whey protein isolate'])
    expect(supplementEnglishFor('濃縮乳清蛋白', 'zh-Hant')).toEqual(['whey protein concentrate'])
    expect(supplementEnglishFor('豌豆分離蛋白', 'zh-Hant')).toEqual(['pea protein isolate'])
    expect(supplementEnglishFor('分離豌豆蛋白', 'zh-Hant')).toEqual(['pea protein isolate'])
    expect(supplementEnglishFor('豌豆濃縮蛋白', 'zh-Hant')).toEqual(['pea protein concentrate'])
    expect(supplementEnglishFor('分离豌豆蛋白', 'zh-Hans')).toEqual(['pea protein isolate'])
    expect(supplementEnglishFor('浓缩豌豆蛋白', 'zh-Hans')).toEqual(['pea protein concentrate'])
  })

  it('keeps the Latin qualifier of a vitamin', () => {
    expect(supplementEnglishFor('维生素c', 'zh-Hans')).toEqual(['vitamin c'])
    expect(supplementEnglishFor('维生素d3', 'zh-Hans')).toEqual(['vitamin d3'])
    expect(supplementEnglishFor('維生素c', 'zh-Hant')).toEqual(['vitamin c'])
  })

  it('finds the labels the display dictionary uses', () => {
    expect(supplementEnglishFor('铬', 'zh-Hans')).toEqual(['chromium'])
    expect(supplementEnglishFor('烟酸', 'zh-Hans')).toEqual(['niacin'])
    expect(supplementEnglishFor('叶酸', 'zh-Hans')).toEqual(['folic acid'])
    expect(supplementEnglishFor('生物素', 'zh-Hans')).toEqual(['biotin'])
    expect(supplementEnglishFor('泛酸', 'zh-Hans')).toEqual(['pantothenic acid'])
  })

  it('leaves Latin words and other languages alone', () => {
    expect(supplementEnglishFor('whey', 'zh-Hans')).toEqual([])
    expect(supplementEnglishFor('乳清蛋白粉', 'en')).toEqual([])
  })
})
