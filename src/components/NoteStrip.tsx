'use client'
// The meal's note, kept in sight while its foods are being logged. Two lines; a tap shows all of it.
import { useContext, useState } from 'react'
import Icon from './Icon'
import { MealNoteContext } from '@/lib/client/mealNoteContext'

/** `pinned`: on a page of its own, it stays at the top while the page scrolls. */
export function NoteStrip({ pinned }: { pinned?: boolean }) {
  const note = useContext(MealNoteContext)
  const [open, setOpen] = useState(false)
  if (!note) return null
  return (
    <button type="button" className={pinned ? 'note-strip pinned' : 'note-strip'} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      <span className="lrow-i" style={{ '--tint': 'var(--yellow)' } as React.CSSProperties}><Icon name="note" /></span>
      <span className={open ? 'note-strip-t' : 'note-strip-t clamp2'}>{note}</span>
    </button>
  )
}
