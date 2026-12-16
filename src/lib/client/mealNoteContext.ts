'use client'
import { createContext, useContext, useEffect } from 'react'

/** The note of the meal being logged right now, or null outside of that. */
export const MealNoteContext = createContext<string | null>(null)

/** Says where food is about to go; returns the way to take it back. */
export const LoggingAtContext = createContext<(date: string, meal: string) => () => void>(() => () => {})

/** A screen that lets the meal or the day be changed says which one is picked, so its note follows. */
export function useLoggingAt(date: string | null, meal: string) {
  const claim = useContext(LoggingAtContext)
  useEffect(() => (date ? claim(date, meal) : undefined), [claim, date, meal])
}
