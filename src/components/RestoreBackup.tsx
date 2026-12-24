'use client'
// The on-phone app only: taking back a backup file. In Settings, and where the diary could not be opened.
import { useRef, useState, type ReactNode } from 'react'
import type { T } from '@/i18n'
import { ApiError } from '@/lib/client/api'
import { apiFetch } from '@/lib/client/transport'
import { errorText, toast } from './ui'

/** `pick` lets the person choose the file; `field` has to be on the page for it. */
export function useRestore(t: T): { busy: boolean; pick: () => void; field: ReactNode } {
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function restore(file: File) {
    if (!window.confirm(t('local.restoreConfirm'))) return
    setBusy(true)
    try {
      const res = await apiFetch('/api/local/restore', { method: 'POST', body: file, headers: { 'content-type': 'application/gzip' } })
      if (!res.ok) throw new ApiError(res.status, res.status === 400 ? 'not_a_backup' : 'internal', '')
      toast(t('local.restored'))
      // every screen reads from the restored database: start over
      setTimeout(() => window.location.replace('/'), 900)
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'not_a_backup' ? t('local.notABackup') : errorText(e, t), true)
      setBusy(false)
    }
  }

  const field = (
    <input
      ref={input}
      type="file"
      accept=".gz,.tgz,application/gzip,application/x-gzip,application/octet-stream"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (f) void restore(f)
      }}
    />
  )
  return { busy, pick: () => input.current?.click(), field }
}

/** Instead of "Something went wrong" when the phone's own database does not open: what to do now. */
export function DiaryNotOpen({ t }: { t: T }) {
  const backup = useRestore(t)
  return (
    <div className="app">
      <div className="empty" role="alert" style={{ marginTop: '22vh' }}>
        <b>{t('local.notOpen')}</b>
        <p>{t('local.notOpenHint')}</p>
        <button className="btn" style={{ marginTop: 16, width: '100%' }} disabled={backup.busy} onClick={() => window.location.reload()}>
          {t('common.retry')}
        </button>
        <button className="btn tinted" style={{ marginTop: 10, width: '100%' }} disabled={backup.busy} onClick={backup.pick}>
          {backup.busy ? t('common.loading') : t('local.restore')}
        </button>
        {backup.field}
      </div>
    </div>
  )
}
