'use client'
// "Estimate with AI": the person describes the meal, copies a prompt into whatever AI chat they use, and
// pastes the answer back. Nothing leaves openNutrition but text on the clipboard. It is a step inside the
// sheet it was opened from (quick entry, a meal's note), not a second sheet on top of it.
import { useMemo, useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { toast } from './ui'
import { chatLinks, estimatePrompt, parseEstimate, type PastedItem } from '@/lib/aiText'
import { copyText } from '@/lib/client/clipboard'

export function AiEstimateStep({ onBack, onUse, onLog, initialMeal = '', busy = false }: { onBack: () => void; /** the values go to the form to be looked over; without onLog this is the only way on */ onUse: (item: PastedItem) => void; /** logged as they are */ onLog?: (item: PastedItem) => void; /** the meal already described elsewhere (a meal's note) */ initialMeal?: string; busy?: boolean }) {
  const { t, fmt, user } = useApp()
  const [meal, setMeal] = useState(initialMeal)
  const [answer, setAnswer] = useState('')
  const parsed = useMemo(() => (answer.trim() ? parseEstimate(answer) : null), [answer])
  const prompt = useMemo(() => {
    let language = 'English'
    try {
      language = new Intl.DisplayNames(['en'], { type: 'language' }).of(user.locale) ?? language
    } catch {}
    return estimatePrompt(language, meal)
  }, [user.locale, meal])
  const ready = meal.trim().length >= 2
  const links = ready ? chatLinks(prompt) : []
  async function copyPrompt() {
    const ok = await copyText(prompt)
    toast(ok ? t('estimate.copied') : t('common.copyFailed'), !ok)
  }
  // the chat opens with the prompt typed in; it is on the clipboard too, for a chat that asks to sign in first
  function openChat() {
    void copyText(prompt).then((ok) => ok && toast(t('estimate.openedCopied')))
  }
  const n = parsed?.nutrients
  return (
    <>
      <button type="button" className="btn tinted xs !w-auto mb-3" onClick={onBack}><Icon name="chevronLeft" /> {t('common.back')}</button>
      <p className="small muted mb-3">{t('estimate.hint')}</p>
      <textarea className="field on2 desc-in mb-2" autoFocus={!initialMeal} value={meal} onChange={(e) => setMeal(e.target.value)} placeholder={t('estimate.placeholder')} aria-label={t('estimate.meal')} />
      {/* the ways on appear once there is a meal to ask about: copy, or open a chat with it typed in */}
      {ready && (
        <div className="flex gap-2 mb-4">
          <button type="button" className="btn tinted sm flex-1" onClick={() => void copyPrompt()}><Icon name="copy" /> {t(links.length ? 'estimate.copyShort' : 'estimate.copy')}</button>
          {links.map((l) => (
            <a key={l.id} className="btn tinted sm flex-1" href={l.url} target="_blank" rel="noopener noreferrer" onClick={openChat} aria-label={t('estimate.openIn', { app: l.name })}>
              <Icon name="sparkles" /> {l.name}
            </a>
          ))}
        </div>
      )}
      <textarea className="field on2 desc-in mb-2" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={t('estimate.pastePlaceholder')} aria-label={t('estimate.answer')} />
      {answer.trim() && !parsed && <p className="small text-red-500 mb-2" role="alert">{t('estimate.unreadable')}</p>}
      {parsed && n && (
        <div className="card mb-2" aria-live="polite">
          <div className="font-semibold">{parsed.name}</div>
          <div className="small muted num">
            {[n.energy !== undefined && fmt.energy(n.energy), n.protein !== undefined && `${fmt.num(n.protein, 0)} g ${t('nutrient.protein')}`, n.carbohydrate !== undefined && `${fmt.num(n.carbohydrate, 0)} g ${t('nutrient.carbohydrate')}`, n.fat !== undefined && `${fmt.num(n.fat, 0)} g ${t('nutrient.fat')}`, n.alcohol && `${fmt.num(n.alcohol, 0)} g ${t('nutrient.alcohol')}`].filter(Boolean).join(' · ')}
          </div>
          {parsed.skipped > 0 && <p className="small text-amber-500 mt-1" role="alert">{t('estimate.incomplete', { n: parsed.skipped })}</p>}
        </div>
      )}
      {/* nothing to log until an answer has been read: no greyed-out buttons taking the space above the keyboard */}
      {parsed && <div className="sheet-foot">
        {onLog ? (
          <>
            <button className="btn primary" disabled={!parsed || busy} onClick={() => parsed && onLog(parsed)}>
              {t('food.log')}
              {n?.energy !== undefined && <span className="opacity-70 font-medium">· {fmt.energy(n.energy)}</span>}
            </button>
            <button className="btn tinted" disabled={!parsed || busy} onClick={() => parsed && onUse(parsed)}>{t('estimate.edit')}</button>
          </>
        ) : (
          <button className="btn primary" disabled={!parsed || busy} onClick={() => parsed && onUse(parsed)}>{t('estimate.use')}</button>
        )}
      </div>}
    </>
  )
}
