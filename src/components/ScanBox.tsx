'use client'
// The camera with a field to type the barcode under it, for use inside a sheet or a form.
import { useState } from 'react'
import type { BarcodeFormat } from '@/lib/barcode'
import { useApp } from './AppProvider'
import { BarcodeScanner } from './BarcodeScanner'

export function ScanBox({ onCode, note }: { onCode: (code: string, format?: BarcodeFormat) => void; note?: string | null }) {
  const { t } = useApp()
  const [code, setCode] = useState('')
  return (
    <div className="card !bg-surface mb-3">
      <BarcodeScanner onDetected={onCode} paused={false} />
      <form className="flex flex-wrap gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); onCode(code) }}>
        <input className="field on2 flex-[1_1_11rem] !w-auto min-w-0 num" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, ''))} placeholder={t('scan.manual')} aria-label={t('scan.manual')} />
        <button className="btn tinted !w-auto shrink-0 px-4" disabled={code.length < 8}>{t('scan.lookup')}</button>
      </form>
      {note && <p className="small muted mt-2" role="status">{note}</p>}
    </div>
  )
}
