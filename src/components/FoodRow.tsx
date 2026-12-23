'use client'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'
import { useApp } from './AppProvider'
import { lastPortion, sheetFoodFromFood } from './FoodSheet'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { portionFor } from './units'
import Icon from './Icon'
import { foodName } from '@/lib/client/foodName'

/**
 * One food in a list. A recent food shows the portion eaten last time; with `onQuick` it gets a
 * "+" that logs that portion again without opening the sheet.
 */
export function FoodRow({ food, onClick, onQuick, checked, showDensity }: { food: Food; onClick: () => void; onQuick?: () => void; checked?: boolean; showDensity?: boolean }) {
  const { t, fmt, user } = useApp()
  const last = lastPortion(food, t, user.unitSystem === 'imperial')
  const e = last ? last.energy : food.nutrients.energy
  const per = last ? last.label : food.basisUnit === 'g' ? '100 g' : food.basisUnit === 'ml' ? '100 ml' : t('common.serving')
  // Recent foods show macros for the last logged portion, matching the energy figure.
  let macros = food.nutrients
  if (last && food.last) {
    try {
      const basis = sheetFoodFromFood(food).basis
      macros = nutrientsFor(basis, portionFor(basis, food.last, user.unitSystem === 'imperial')).nutrients
    } catch {
      // Fall back to the standard-basis nutrients for legacy portions.
    }
  }
  const main = (
    <button className={'lrow tap' + (checked ? ' picked' : '')} onClick={onClick} aria-pressed={checked === undefined ? undefined : checked}>
      {checked !== undefined && <span className={'pick-box' + (checked ? ' on' : '')} aria-hidden="true">{checked && <Icon name="check" />}</span>}
      <span className="lrow-m">
        <span className="lrow-t clamp2" title={food.name}>{foodName(food, user.locale)}</span>
        <span className="lrow-s truncate">
          {food.times ? <span className="text-acc-ink num">{t('add.times', { n: food.times })} · </span> : null}
          {food.brand ? `${food.brand} · ` : ''}
          {food.source === 'csv' && food.attribution ? food.attribution.split(': ')[0] : t(`source.${food.source}` as MessageKey)}
          {food.status === 'pending' && ` · ${t('food.pending').split('.')[0]}`}
          {food.completeness < 0.5 && <span className="miss"> · {Math.round(food.completeness * 100)}%</span>}
          {showDensity && food.nutrients.protein !== undefined && (food.nutrients.energy ?? 0) >= 10 && <span className="text-acc-ink"> · {t('add.densityValue', { g: fmt.num((food.nutrients.protein / food.nutrients.energy!) * 100, 1) })}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-[0.75rem] leading-4 num">
          {([
            ['carbohydrate', 'C', 'var(--carbs)'],
            ['fat', 'F', 'var(--fat)'],
            ['protein', 'P', 'var(--protein)'],
          ] as const).map(([key, short, color]) => {
            const value = macros[key]
            return value === undefined ? null : (
              <span key={key} className="inline-flex items-center gap-1 whitespace-nowrap">
                <span aria-hidden="true" className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: color }} />
                <span className="muted">{short}</span>
                <span>{fmt.num(value, 1)} g</span>
              </span>
            )
          })}
        </span>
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
