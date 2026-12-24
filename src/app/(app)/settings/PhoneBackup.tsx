'use client'
// Settings → Privacy & data, in the on-phone app only: the whole database as one file, and the way
// back. With no server there is no other copy, so this is the person's safety net.
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { useRestore } from '@/components/RestoreBackup'
import { Row, Section, toast, errorText } from '@/components/ui'
import { saveFromApi } from '@/lib/client/saveFile'

export function PhoneBackup() {
  const { t } = useApp()
  const [saving, setSaving] = useState(false)
  const backup = useRestore(t)
  const busy = saving || backup.busy

  async function save() {
    setSaving(true)
    try {
      await saveFromApi('/api/local/backup', 'opennutrition-backup.tar.gz')
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section title={t('local.backupTitle')} footer={t('local.backupHint')}>
      <Row icon="download" tint="var(--blue)" title={saving ? t('common.loading') : t('local.backup')} onClick={busy ? undefined : () => void save()} />
      <Row icon="clock" tint="var(--orange)" title={backup.busy ? t('common.loading') : t('local.restore')} onClick={busy ? undefined : backup.pick} />
      {backup.field}
    </Section>
  )
}
