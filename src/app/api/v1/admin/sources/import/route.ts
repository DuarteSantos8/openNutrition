import { z } from 'zod'
import { CSV_TABLE_ID, csvTableId, CsvError, type CsvDataset } from '@/modules/sources/csv'
import { importCsvTable, previewCsvImport } from '@/modules/sources/csv-import'
import { checkedCsvPreview, consumeCsvPreview, rememberCsvPreview } from '@/modules/sources/preview-tokens'
import { withAdmin } from '@/server/api'
import { fetchPublicText } from '@/server/publicFetch'
import { HttpError, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

const MAX_CSV_BYTES = 10 * 1024 * 1024

const importSchema = z.object({
  name: z.string().trim().min(1).max(120),
  license: z.string().trim().min(1).max(120),
  tableId: z.string().trim().max(24).optional(),
  attribution: z.string().trim().max(240).optional(),
  sourceUrl: z.string().trim().max(300).optional(),
  per: z.enum(['g', 'ml', 'serving']).default('g'),
  language: z.string().trim().max(20).optional(),
  csvUrl: z.string().trim().max(500).optional(),
  previewToken: z.string().trim().max(100).optional(),
  dryRun: z.enum(['1', 'true']).optional(),
})

const textOf = (form: FormData, key: string) => {
  const v = form.get(key)
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** Admin: import a CSV food table from an uploaded file or a link, or only check what it would do. */
export const POST = route(async (req) => {
  const { db, user } = await withAdmin(req)
  limit('csv-import', user.id, LIMITS.csvImport)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_CSV_BYTES + 1024 * 1024) throw new HttpError(413, 'too_large', 'The upload is too large')
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    throw new HttpError(400, 'bad_form', 'Send the file as a form upload')
  }
  const input = importSchema.parse({
    name: textOf(form, 'name'),
    license: textOf(form, 'license'),
    tableId: textOf(form, 'tableId'),
    attribution: textOf(form, 'attribution'),
    sourceUrl: textOf(form, 'sourceUrl'),
    per: textOf(form, 'per') ?? 'g',
    language: textOf(form, 'language'),
    csvUrl: textOf(form, 'csvUrl'),
    previewToken: textOf(form, 'previewToken'),
    dryRun: textOf(form, 'dryRun'),
  })
  const raw = form.get('file')
  const file = raw && typeof raw === 'object' && 'text' in raw ? (raw as unknown as File) : null
  if (!!file === !!input.csvUrl) throw new HttpError(400, 'choose_source', 'Choose a CSV file or paste a link to one')
  const id = input.tableId || csvTableId(input.name)
  if (!CSV_TABLE_ID.test(id)) throw new HttpError(400, 'invalid_table_id', 'The table id must be up to 24 lower-case letters, digits or dashes')
  let sourceUrl: string | null = null
  if (input.sourceUrl) {
    try {
      const u = new URL(input.sourceUrl)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('scheme')
      sourceUrl = input.sourceUrl
    } catch {
      throw new HttpError(400, 'bad_url', 'The source link must be an http or https address')
    }
  }

  let text: string
  let sourceName: string
  if (file) {
    if (file.size > MAX_CSV_BYTES) throw new HttpError(413, 'too_large', 'The CSV file is larger than 10 MB')
    text = await file.text()
    sourceName = file.name || 'upload.csv'
  } else if (input.dryRun) {
    const fetched = await fetchPublicText(input.csvUrl!, { maxBytes: MAX_CSV_BYTES, timeoutMs: 20_000, accept: 'text/csv,text/plain,*/*' })
    text = fetched.text
    sourceName = fetched.url.slice(0, 300)
  } else {
    // import the exact bytes the preview checked, not a second download of a link that may have changed
    const checked = checkedCsvPreview(input.previewToken, user.id, input.csvUrl!)
    if (!checked) throw new HttpError(400, 'preview_expired', 'Check the table again before importing')
    text = checked.text
    sourceName = checked.sourceName
  }
  const ds: CsvDataset = {
    id,
    name: input.name,
    license: input.license,
    attribution: input.attribution ?? '',
    url: sourceUrl,
    per: input.per,
    language: input.language || null,
  }
  try {
    if (input.dryRun) {
      const preview = await previewCsvImport(db, ds, text)
      const previewToken = file ? undefined : rememberCsvPreview(user.id, input.csvUrl!, text, sourceName)
      return json({ dryRun: true, ...preview, ...(previewToken ? { previewToken } : {}) })
    }
    const result = await importCsvTable(db, ds, text, sourceName)
    if (!file) consumeCsvPreview(input.previewToken)
    return json({ dryRun: false, ...result }, { status: 201 })
  } catch (e) {
    if (e instanceof CsvError) throw new HttpError(400, e.code, e.message)
    throw e
  }
})
