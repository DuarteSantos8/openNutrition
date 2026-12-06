import { config } from '@/server/config'
import { json } from '@/server/http'
import { LICENSES } from '@/modules/sources/licenses'

/** Which data sources this server uses, with their licences. Public: shown on the about page. */
export async function GET() {
  const c = config()
  return json({
    sources: [
      { id: 'off', name: 'Open Food Facts', live: c.OFF_ENABLED, license: LICENSES.off },
      { id: 'usda', name: 'USDA FoodData Central', live: c.USDA_ENABLED && !!c.USDA_API_KEY, license: LICENSES.usda },
      { id: 'swiss', name: 'Swiss Food Composition Database', live: false, license: LICENSES.swiss },
      { id: 'tfda', name: 'Taiwan Food Nutrient Database', live: false, license: LICENSES.tfda },
      { id: 'dsld', name: 'NIH Dietary Supplement Label Database', live: c.DSLD_ENABLED, license: LICENSES.dsld },
      { id: 'user', name: 'Community contributions', live: false, license: LICENSES.user },
    ],
    operator: {
      name: c.PRIVACY_OPERATOR?.trim() || null,
      contact: c.PRIVACY_CONTACT?.trim() || null,
      backupRetention: c.PRIVACY_BACKUP_RETENTION?.trim() || null,
    },
    ai: { provider: c.AI_PROVIDER, thirdParty: c.AI_IS_THIRD_PARTY || c.AI_PROVIDER === 'openai-compatible' },
  })
}
