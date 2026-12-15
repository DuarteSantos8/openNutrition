import { z } from 'zod'
import { isLocale } from '@/i18n/locales'
import type { NameMap } from '@/lib/supplements/translation'

export interface NameFile {
  supplements?: Record<string, NameMap>
  ingredients?: Record<string, NameMap>
}

const NameMapSchema = z.record(z.string(), z.string().trim().min(1)).superRefine((map, ctx) => {
  for (const locale of Object.keys(map)) {
    if (!isLocale(locale)) ctx.addIssue({ code: 'custom', message: `unknown locale: ${locale}` })
  }
})

const NameFileSchema = z.strictObject({
  supplements: z.record(z.string(), NameMapSchema).optional(),
  ingredients: z.record(z.string(), NameMapSchema).optional(),
})

export function parseNameFile(raw: unknown): NameFile {
  return NameFileSchema.parse(raw)
}
