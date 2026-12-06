// One-off: turns db/legacy-drizzle/meta/0017_snapshot.json (the schema as drizzle migrations 0000-0017 left
// it) into the Liquibase baseline under db/changelog/0001-baseline/. After that the YAML is the
// source of truth and is edited by hand; this script only stays as a record of how it was made.
//
//   node scripts/db/snapshot-to-liquibase.mjs [path/to/snapshot.json]
//
// Types that differ between PostgreSQL and MariaDB are written as ${properties} (see
// db/changelog/properties.yaml). Every name (primary keys, unique constraints, indexes, foreign
// keys) is kept exactly as drizzle-kit made it, so later changesets can refer to it.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { toYaml } from './yaml.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SNAPSHOT = process.argv[2] ?? path.join(ROOT, 'db/legacy-drizzle/meta/0017_snapshot.json')
const OUT = path.join(ROOT, 'db/changelog/0001-baseline')
const AUTHOR = 'opennutrition'

const snap = JSON.parse(await readFile(SNAPSHOT, 'utf8'))
const tables = Object.values(snap.tables)

/** Text columns that are part of a key or an index: MariaDB can only index them as VARCHAR. */
function keyColumns(t) {
  const keys = new Set()
  for (const c of Object.values(t.columns)) if (c.primaryKey) keys.add(c.name)
  for (const pk of Object.values(t.compositePrimaryKeys)) pk.columns.forEach((c) => keys.add(c))
  for (const u of Object.values(t.uniqueConstraints)) u.columns.forEach((c) => keys.add(c))
  for (const i of Object.values(t.indexes)) for (const c of i.columns) if (!c.isExpression) keys.add(c.expression)
  for (const f of Object.values(t.foreignKeys)) f.columnsFrom.forEach((c) => keys.add(c))
  return keys
}

function columnType(c, keys) {
  switch (c.type) {
    case 'uuid':
      return '${uuid}'
    case 'text':
      return keys.has(c.name) ? '${key_text}' : '${text}'
    case 'jsonb':
      return '${json}'
    case 'timestamp with time zone':
      return '${tstz}'
    case 'real':
      return '${real}'
    case 'boolean':
      return '${bool}'
    case 'integer':
      return 'INTEGER'
    case 'serial':
      return 'INTEGER'
    case 'date':
      return 'DATE'
    default:
      throw new Error(`no mapping for column type ${c.type} (${c.name})`)
  }
}

function columnDefault(c) {
  const d = c.default
  if (d === undefined) return {}
  if (d === 'gen_random_uuid()') return { defaultValueComputed: '${uuid_default}' }
  if (d === 'now()') return { defaultValueComputed: '${now}' }
  if (d === "'{}'::jsonb") return { defaultValueComputed: '${json_empty_object}' }
  if (d === "'[]'::jsonb") return { defaultValueComputed: '${json_empty_array}' }
  if (typeof d === 'boolean') return { defaultValueBoolean: d }
  if (typeof d === 'number') return { defaultValueNumeric: d }
  if (typeof d === 'string' && /^'.*'$/.test(d)) return { defaultValue: d.slice(1, -1) }
  throw new Error(`no mapping for default ${JSON.stringify(d)} (${c.name})`)
}

const notTable = (name) => ({ preConditions: [{ onFail: 'MARK_RAN' }, { onSqlOutput: 'IGNORE' }, { not: [{ tableExists: { tableName: name } }] }] })

function tableChangeSet(t) {
  const keys = keyColumns(t)
  const singlePk = Object.values(t.columns).filter((c) => c.primaryKey)
  const columns = Object.values(t.columns).map((c) => {
    const constraints = {}
    if (c.primaryKey) Object.assign(constraints, { primaryKey: true, primaryKeyName: `${t.name}_pkey` })
    if (c.notNull && !c.primaryKey) constraints.nullable = false
    const col = { name: c.name, type: columnType(c, keys), ...columnDefault(c) }
    if (c.type === 'serial') col.autoIncrement = true
    if (Object.keys(constraints).length) col.constraints = constraints
    return { column: col }
  })
  const changes = [{ createTable: { tableName: t.name, columns } }]
  if (singlePk.length > 1) throw new Error(`${t.name}: several primaryKey columns`)
  for (const pk of Object.values(t.compositePrimaryKeys)) {
    changes.push({ addPrimaryKey: { tableName: t.name, constraintName: pk.name, columnNames: pk.columns.join(', ') } })
  }
  for (const u of Object.values(t.uniqueConstraints)) {
    changes.push({ addUniqueConstraint: { tableName: t.name, constraintName: u.name, columnNames: u.columns.join(', ') } })
  }
  for (const i of Object.values(t.indexes)) {
    if (i.method !== 'btree' || i.columns.some((c) => c.isExpression)) continue // trigram indexes: see below
    if (i.where) throw new Error(`${i.name}: partial indexes are not mapped`)
    changes.push({
      createIndex: {
        tableName: t.name,
        indexName: i.name,
        ...(i.isUnique ? { unique: true } : {}),
        columns: i.columns.map((c) => ({ column: { name: c.expression } })),
      },
    })
  }
  return { changeSet: { id: `0001-baseline-${t.name}`, author: AUTHOR, ...notTable(t.name), changes } }
}

const action = (a) => a.toUpperCase()

function fkChangeSet(t) {
  const fks = Object.values(t.foreignKeys)
  if (!fks.length) return null
  return {
    changeSet: {
      id: `0001-baseline-${t.name}-fks`,
      author: AUTHOR,
      preConditions: [{ onFail: 'MARK_RAN' }, { onSqlOutput: 'IGNORE' }, { not: [{ foreignKeyConstraintExists: { foreignKeyTableName: t.name, foreignKeyName: fks[0].name } }] }],
      changes: fks.map((f) => ({
        addForeignKeyConstraint: {
          constraintName: f.name,
          baseTableName: f.tableFrom,
          baseColumnNames: f.columnsFrom.join(', '),
          referencedTableName: f.tableTo,
          referencedColumnNames: f.columnsTo.join(', '),
          onDelete: action(f.onDelete),
          onUpdate: action(f.onUpdate),
        },
      })),
    },
  }
}

const trigram = tables.flatMap((t) =>
  Object.values(t.indexes)
    .filter((i) => i.method === 'gin')
    .map((i) => `CREATE INDEX IF NOT EXISTS "${i.name}" ON "${t.name}" USING gin (${i.columns.map((c) => c.expression).join(', ')});`),
)

const files = []
files.push([
  '001-extensions.yaml',
  [
    {
      changeSet: {
        id: '0001-baseline-extensions',
        author: AUTHOR,
        dbms: 'postgresql',
        comment: 'Trigram similarity for food and supplement search (PostgreSQL only).',
        changes: [{ sql: { sql: 'CREATE EXTENSION IF NOT EXISTS pg_trgm;' } }],
      },
    },
  ],
])
const sorted = [...tables].sort((a, b) => a.name.localeCompare(b.name))
for (const t of sorted) files.push([`010-${t.name}.yaml`, [tableChangeSet(t)]])
const fkSets = sorted.map(fkChangeSet).filter(Boolean)
files.push(['080-foreign-keys.yaml', fkSets])
files.push([
  '090-trigram-indexes.yaml',
  [
    {
      changeSet: {
        id: '0001-baseline-trigram-indexes',
        author: AUTHOR,
        dbms: 'postgresql',
        comment: 'GIN trigram indexes behind the fuzzy search (PostgreSQL only; MariaDB searches without them).',
        changes: [{ sql: { sql: trigram.join('\n') } }],
      },
    },
  ],
])

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
const header = '# Baseline: the schema as drizzle migrations 0000-0017 left it.\n# Made once by scripts/db/snapshot-to-liquibase.mjs; edit by hand from here on, and never change a changeset that has run.\n'
for (const [name, sets] of files) await writeFile(path.join(OUT, name), header + toYaml({ databaseChangeLog: sets }))
console.log(`${files.length} files, ${sorted.length} tables, ${fkSets.length} foreign-key changesets`)
