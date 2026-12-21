'use client'
// The on-phone app, while its database starts: on the very first start the food catalogue is
// unpacked, which takes a few seconds, and a blank skeleton alone would look stuck.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useT } from '@/i18n/client'
import { browserLocale } from '@/i18n/locales'
import { hideBoot, holdBoot } from '@/lib/client/boot'

export function LocalBoot() {
  const [step, setStep] = useState('opening')
  useEffect(() => {
    let off = () => {}
    let gone = false
    void import('@local/client').then((m) => {
      if (gone) return
      m.warmUp()
      setStep(m.bootState().step)
      off = m.onBoot(setStep)
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  // the phone's language after hydration, so the exported English HTML and the first render agree
  const t = useT(useSyncExternalStore(() => () => {}, browserLocale, () => 'en'))
  const text = step === 'error' ? t('local.boot.failed') : step === 'catalogue' ? t('local.boot.catalogue') : t('local.boot.opening')
  // the first start can take a while: the boot screen stays and says what is happening
  useEffect(() => {
    if (step === 'error') hideBoot(true)
    else holdBoot(text)
  }, [step, text])
  return <p className="text-center small muted" style={{ marginTop: 20 }} role="status">{text}</p>
}
