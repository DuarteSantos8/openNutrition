// The shape of one tool: what it needs (permission), how it is described to assistants, its
// input, and what it does on the caller's data.
import type { z } from 'zod'
import type { ToolCtx } from './context'
import type { McpScope } from './scopes'

export interface ToolAnnotations {
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: boolean
}

export interface ToolDef<I extends z.ZodObject = z.ZodObject> {
  name: string
  title: string
  description: string
  scope: McpScope
  annotations: ToolAnnotations
  input: I
  run: (ctx: ToolCtx, input: z.infer<I>) => Promise<Record<string, unknown>>
}

export const defineTool = <I extends z.ZodObject>(def: ToolDef<I>): ToolDef<I> => def

