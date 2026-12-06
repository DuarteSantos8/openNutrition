// Generates db/generated/<dbms>.json from db/changelog with `liquibase update-sql` in offline mode:
// the SQL of every changeset, split per changeset, with the ledger fields (checksum, description)
// Liquibase itself would write. src/db/migrate/runner.ts applies it where there is no Java: the
// app's AUTO_MIGRATE, PGlite in dev and tests, and the phone.
//
//   node scripts/db/gen-sql.mjs          write both files
//   node scripts/db/gen-sql.mjs --check  fail when they are not up to date (CI)
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CHANGELOG, ROOT, liquibase } from './liquibase.mjs'

const TARGETS = [
  { dbms: 'postgresql', offline: 'offline:postgresql?version=17' },
  { dbms: 'mariadb', offline: 'offline:mariadb?version=10.11' },
]

/** Splits a VALUES (...) list into its literals ('' and \' escapes, NULL, numbers, functions). */
function values(list) {
  const out = []
  let i = 0
  while (i < list.length) {
    while (list[i] === ' ' || list[i] === ',') i++
    if (i >= list.length) break
    if (list[i] === "'") {
      let s = ''
      i++
      for (;;) {
        if (list[i] === '\\' && list[i + 1] !== undefined) {
          s += list[i + 1]
          i += 2
        } else if (list[i] === "'" && list[i + 1] === "'") {
          s += "'"
          i += 2
        } else if (list[i] === "'") {
          i++
          break
        } else s += list[i++]
      }
      out.push(s)
    } else {
      let depth = 0
      let s = ''
      while (i < list.length && (depth > 0 || list[i] !== ',')) {
        if (list[i] === '(') depth++
        if (list[i] === ')') depth--
        s += list[i++]
      }
      s = s.trim()
      out.push(s.toUpperCase() === 'NULL' ? null : s)
    }
  }
  return out
}

/** Statements of a block of Liquibase output: split at a semicolon that ends a line. */
function statements(block) {
  return block
    .split(/;[ \t]*\r?\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .map((s) => s.replace(/;$/, '').trim())
    .filter(Boolean)
}

function parse(dbms, sql) {
  const parts = sql.replace(/^Liquibase command .*$/gm, '').split(/^--\s+Changeset (.+)$/m)
  const head = statements(parts[0])
  const createTable = head.filter((s) => /^CREATE TABLE\s+\S*databasechangelog\b/i.test(s))
  if (createTable.length !== 1) throw new Error(`${dbms}: expected the CREATE TABLE of the ledger before the first changeset`)
  const table = createTable[0].match(/^CREATE TABLE\s+(\S+)/i)[1].replace(/^public\./i, '')
  let liquibaseVersion = ''
  const changeSets = []
  for (let i = 1; i < parts.length; i += 2) {
    const ident = parts[i].trim()
    const [filename, id, author] = ident.split('::')
    const stmts = statements(parts[i + 1])
    const insert = stmts.findIndex((s) => new RegExp(`^INSERT INTO\\s+\\S*${table}\\s*\\(`, 'i').test(s))
    if (insert < 0) throw new Error(`${dbms}: no ledger row for ${ident}`)
    const m = stmts[insert].match(/\(([^)]*)\)\s*VALUES\s*\(([\s\S]*)\)$/i)
    const cols = m[1].split(',').map((c) => c.trim().toUpperCase())
    const vals = values(m[2])
    const row = Object.fromEntries(cols.map((c, j) => [c, vals[j]]))
    liquibaseVersion = row.LIQUIBASE ?? liquibaseVersion
    changeSets.push({
      id,
      author,
      filename,
      md5sum: row.MD5SUM,
      description: row.DESCRIPTION ?? '',
      comments: row.COMMENTS ?? '',
      baseline: /(^|\/)0001-baseline\//.test(filename),
      statements: stmts.filter((_, j) => j !== insert),
    })
  }
  // Connected to MariaDB, Liquibase names its ledger DATABASECHANGELOG; offline it writes it in
  // lower case. MariaDB on Linux tells the two apart, so the runner uses the name Liquibase reads.
  if (dbms === 'mariadb') {
    const upper = table.toUpperCase()
    return { dbms, liquibase: liquibaseVersion, table: upper, createTable: createTable.map((s) => s.replace(/^(CREATE TABLE\s+)\S+/i, `$1${upper}`)), changeSets }
  }
  return { dbms, liquibase: liquibaseVersion, table, createTable, changeSets }
}

const check = process.argv.includes('--check')
const tmp = await mkdtemp(path.join(os.tmpdir(), 'on-lb-'))
let stale = false
try {
  for (const t of TARGETS) {
    // offline mode keeps its own ledger in a CSV: a fresh one makes it emit every changeset
    const csv = `{tmp}/${t.dbms}.csv`
    const sql = liquibase(
      ['--search-path={root}', `--changelog-file=${CHANGELOG}`, `--url=${t.offline}&outputLiquibaseSql=all&changeLogFile=${csv}`, '--log-level=WARNING', 'update-sql'],
      { tmp, capture: true },
    )
    const json = JSON.stringify(parse(t.dbms, sql), null, 2) + '\n'
    const file = path.join(ROOT, 'db/generated', `${t.dbms}.json`)
    if (check) {
      const old = await readFile(file, 'utf8').catch(() => '')
      if (old !== json) {
        console.error(`${path.relative(ROOT, file)} is not up to date: run npm run db:gen-sql`)
        stale = true
      }
    } else {
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, json)
      console.log(`${path.relative(ROOT, file)}: ${JSON.parse(json).changeSets.length} changesets`)
    }
  }
} finally {
  await rm(tmp, { recursive: true, force: true })
}
if (stale) process.exit(1)
