'use client'
// Settings, Daily targets: own goals for vitamins, minerals and everything else, at least and at most (#101).
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { NumberInput, Section, Sheet, toast } from '@/components/ui'
import type { MessageKey } from '@/i18n'
import { invalidate } from '@/lib/client/api'
import { nutrientIcon } from '@/lib/client/icons'
import { GOAL_CODES, goalLabel, nutrientGoals, withGoal, type NutrientGoal } from '@/lib/nutrientGoals'
import { referenceFor, referencePerson } from '@/lib/nutrients/dri'
import { NUTRIENT_BY_CODE, type NutrientCode } from '@/lib/nutrients/registry'
import { usePatchMe } from './usePatchMe'

export function NutrientGoalsSection() {
  const { t, fmt, user } = useApp()
  const patch = usePatchMe()
  const goals = nutrientGoals(user.settings)
  const set = GOAL_CODES.filter((c) => goals[c])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<NutrientCode | null>(null)
  const name = (c: NutrientCode) => t(`nutrient.${c}` as MessageKey)
  const unit = (c: NutrientCode) => NUTRIENT_BY_CODE[c].unit

  async function save(code: NutrientCode, goal: NutrientGoal | null) {
    if (!(await patch({ settings: withGoal(user.settings, code, goal) }))) return
    setEditing(null)
    invalidate('/api/v1/analytics/')
    toast(t('common.saved'))
  }

  return (
    <>
      <Section title={t('ngoal.title')} footer={t('ngoal.hint')}>
        {set.map((c) => (
          <button key={c} type="button" className="lrow tap" onClick={() => setEditing(c)}>
            <span className="lrow-i" style={{ '--tint': 'var(--teal)' } as React.CSSProperties}><Icon name={nutrientIcon(c)} /></span>
            <span className="lrow-m"><span className="lrow-t">{name(c)}</span></span>
            <span className="lrow-v num">{goalLabel(goals[c]!, (v) => fmt.num(v), t)} {unit(c)}</span>
            <span className="lrow-c"><Icon name="chevronRight" /></span>
          </button>
        ))}
        <button type="button" className="lrow tap acc" onClick={() => setAdding(true)}>
          <span className="lrow-i"><Icon name="plus" /></span>
          <span className="lrow-t">{t('ngoal.add')}</span>
        </button>
      </Section>

      <Sheet open={adding} onClose={() => setAdding(false)} title={t('ngoal.add')} full>
        <div className="sect-b mb-3">
          {GOAL_CODES.filter((c) => !goals[c]).map((c) => (
            <button key={c} type="button" className="lrow tap" onClick={() => { setAdding(false); setEditing(c) }}>
              <span className="lrow-i" style={{ '--tint': 'var(--teal)' } as React.CSSProperties}><Icon name={nutrientIcon(c)} /></span>
              <span className="lrow-m"><span className="lrow-t">{name(c)}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={editing && name(editing)}>
        {editing && <GoalForm key={editing} code={editing} goal={goals[editing] ?? null} onSave={(g) => void save(editing, g)} />}
      </Sheet>
    </>
  )
}

function GoalForm({ code, goal, onSave }: { code: NutrientCode; goal: NutrientGoal | null; onSave: (g: NutrientGoal | null) => void }) {
  const { t, fmt, user } = useApp()
  const who = referencePerson(user.settings.profile)
  const ref = referenceFor(code, who.sex, who.age)
  const recommended: NutrientGoal | null = ref ? (ref.limit ? { max: ref.value } : { min: ref.value, ...(ref.ul ? { max: ref.ul } : {}) }) : null
  const [min, setMin] = useState<number | null>(goal?.min ?? null)
  const [max, setMax] = useState<number | null>(goal?.max ?? null)
  const unit = NUTRIENT_BY_CODE[code].unit
  const wrong = min !== null && max !== null && min > max
  const field = (label: string, v: number | null, set: (v: number | null) => void) => (
    <div className="lrow">
      <span className="lrow-m"><span className="lrow-t">{label}</span></span>
      <span className="flex items-center gap-2">
        <NumberInput className="field !w-24 text-right" value={v} onChange={set} placeholder="–" ariaLabel={label} />
        <span className="small dim">{unit}</span>
      </span>
    </div>
  )
  return (
    <>
      <div className="sect-b mb-2">
        {field(t('ngoal.atLeast'), min, setMin)}
        {field(t('ngoal.atMost'), max, setMax)}
      </div>
      {wrong && <p className="small px-1 mb-2 text-[var(--red)]" role="alert">{t('ngoal.wrong')}</p>}
      {recommended && (
        <button type="button" className="btn plain" onClick={() => { setMin(recommended.min ?? null); setMax(recommended.max ?? null) }}>
          {t('ngoal.recommended', { v: `${goalLabel(recommended, (v) => fmt.num(v), t)} ${unit}` })}
        </button>
      )}
      <div className="sheet-foot">
        <button type="button" className="btn primary" disabled={wrong || (!min && !max)} onClick={() => onSave({ ...(min ? { min } : {}), ...(max ? { max } : {}) })}>{t('common.save')}</button>
        {goal && <button type="button" className="btn plain mt-2 !text-[var(--red)]" onClick={() => onSave(null)}>{t('ngoal.remove')}</button>}
      </div>
    </>
  )
}
