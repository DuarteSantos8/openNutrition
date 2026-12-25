'use client'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'
import { useApp } from './AppProvider'
import { lastPortion } from './FoodSheet'
import Icon from './Icon'
import { Macros } from './Macros'
import { foodName } from '@/lib/client/foodName'

/**
 * One food in a list. A recent food shows the portion eaten last time; with `onQuick` it gets a
 * "+" that logs that portion again without opening the sheet.
 */
export function FoodRow({ food, onClick, onQuick, checked, showDensity }: { food: Food; onClick: () => void; onQuick?: () => void; checked?: boolean; showDensity?: boolean }) {
  const { t, fmt, user } = useApp()
  const last = lastPortion(food, t, user.unitSystem === 'imperial')
  const n = last ? last.nutrients : food.nutrients
  const e = n.energy
  // where the numbers come from is on the food's own sheet; here only what tells two foods apart
  const from = food.brand || (last || food.source === 'user' ? null : food.source === 'csv' && food.attribution ? food.attribution.split(': ')[0] : t(`source.${food.source}` as MessageKey))
  const per = last ? last.short : food.basisUnit === 'g' ? '100 g' : food.basisUnit === 'ml' ? '100 ml' : t('common.serving')
  const dense = showDensity && food.nutrients.protein !== undefined && (food.nutrients.energy ?? 0) >= 10 && t('add.densityValue', { g: fmt.num((food.nutrients.protein / food.nutrients.energy!) * 100, 1) })
  const main = (
    <button className={'lrow tap' + (checked ? ' picked' : '')} onClick={onClick} aria-pressed={checked === undefined ? undefined : checked}>
      {checked !== undefined && <span className={'pick-box' + (checked ? ' on' : '')} aria-hidden="true">{checked && <Icon name="check" />}</span>}
      <span className="lrow-m">
        <span className="lrow-t clamp2" title={food.name}>{foodName(food, user.locale)}</span>
        <Macros n={n} after={from || undefined} />
        {(food.times || dense) && (
          <span className="lrow-s truncate num text-acc-ink">
            {[food.times && t('add.times', { n: food.times }), dense].filter(Boolean).join(' · ')}
          </span>
        )}
      </span>
      <span className="lrow-v num text-[0.9375rem]">
        {e !== undefined ? fmt.energyNum(e) : <span className="miss">?</span>}
        <span className="block small dim truncate max-w-[110px]">{per}</span>
      </span>
    </button>
  )
  if (!onQuick || !last || checked !== undefined) return main
  return (
    <div className="lrow-quick">
      {main}
      <button className="quick-add" onClick={onQuick} aria-label={t('add.again', { name: food.name, amount: last.label })}>
        <Icon name="plus" />
      </button>
    </div>
  )
}
