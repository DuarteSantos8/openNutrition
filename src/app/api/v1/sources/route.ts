import { config } from '@/server/config'
import { json } from '@/server/http'
import { getDb } from '@/db'
import { LICENSES } from '@/modules/sources/licenses'
import { listCsvTables, type CsvTable } from '@/modules/sources/csv-import'
import { csvSourceId, isSourceEnabled, loadSourceSettings, type SourceSettings } from '@/modules/sources/settings'

/** Which data sources this server uses, with their licences and switches. Public: about and privacy pages. */
export async function GET() {
  const c = config()
  let settings: SourceSettings = { disabled: [] }
  let tables: CsvTable[] = []
  try {
    const db = await getDb()
    settings = await loadSourceSettings(db)
    tables = await listCsvTables(db)
  } catch {
    // the public about page never fails over this list: no database, no tables
  }
  const enabled = (id: string) => isSourceEnabled(settings, id)
  const live = (id: string, env: boolean) => env && enabled(id)
  return json({
    sources: [
      { id: 'off', name: 'Open Food Facts', live: live('off', c.OFF_ENABLED), enabled: enabled('off'), license: LICENSES.off },
      { id: 'usda', name: 'USDA FoodData Central', live: live('usda', c.USDA_ENABLED && !!c.USDA_API_KEY), enabled: enabled('usda'), license: LICENSES.usda },
      { id: 'swiss', name: 'Swiss Food Composition Database', live: false, enabled: enabled('swiss'), license: LICENSES.swiss },
      { id: 'tfda', name: 'Taiwan Food Nutrient Database', live: false, enabled: enabled('tfda'), license: LICENSES.tfda },
      ...tables.map((t) => {
        const id = csvSourceId(t.id)
        return {
          id,
          tableId: t.id,
          name: t.name,
          live: false,
          enabled: enabled(id),
          count: t.count,
          license: { id: t.license, name: t.license, url: t.url ?? '', attribution: t.attribution, redistributable: true },
        }
      }),
      { id: 'dsld', name: 'NIH Dietary Supplement Label Database', live: live('dsld', c.DSLD_ENABLED), enabled: enabled('dsld'), license: LICENSES.dsld },
      { id: 'user', name: 'Community contributions', live: false, enabled: enabled('user'), license: LICENSES.user },
    ],
    operator: {
      name: c.PRIVACY_OPERATOR?.trim() || null,
      contact: c.PRIVACY_CONTACT?.trim() || null,
      backupRetention: c.PRIVACY_BACKUP_RETENTION?.trim() || null,
    },
    ai: { provider: c.AI_PROVIDER, thirdParty: c.AI_IS_THIRD_PARTY || c.AI_PROVIDER === 'openai-compatible' },
  })
}
