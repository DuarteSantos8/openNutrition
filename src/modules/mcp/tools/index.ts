// Every tool, in the order assistants see them. Each file groups tools of one area.
import type { ToolDef } from '../tool'
import { READ_TOOLS } from './read'
import { WRITE_TOOLS } from './write'
import { DELETE_TOOLS } from './delete'

export const TOOLS: readonly ToolDef[] = [...(READ_TOOLS as unknown as ToolDef[]), ...(WRITE_TOOLS as unknown as ToolDef[]), ...(DELETE_TOOLS as unknown as ToolDef[])]
