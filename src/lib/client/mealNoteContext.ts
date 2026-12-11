'use client'
import { createContext } from 'react'

/** The note of the meal being logged right now, or null outside of that. */
export const MealNoteContext = createContext<string | null>(null)
