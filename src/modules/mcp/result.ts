// Tool answers: structured content plus the same JSON as text (for clients that read only text);
// errors as isError with a code and a sentence, never a stack or an internal id.
import { ZodError } from 'zod'
import { ConversionError } from '@/lib/nutrients/units'
import { HttpError } from '@/server/http'
import { DateError } from './dates'
import { logSafe } from './log'

export type ToolResult = { content: { type: 'text'; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean }

export function ok(data: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
}

export function fail(code: string, message: string): ToolResult {
  return { content: [{ type: 'text', text: `${code}: ${message}` }], isError: true }
}

export class ToolError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

export function failFrom(e: unknown): ToolResult {
  if (e instanceof ToolError) return fail(e.code, e.message)
  if (e instanceof DateError) return fail('invalid_date', e.message)
  if (e instanceof HttpError) return fail(e.code, e.message)
  if (e instanceof ConversionError) return fail('conversion', e.message)
  if (e instanceof ZodError) return fail('invalid_input', e.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '))
  console.error('mcp tool:', logSafe(e))
  return fail('internal', 'Something went wrong on the server')
}
