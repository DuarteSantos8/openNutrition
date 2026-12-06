// Runs Liquibase: the `liquibase` on PATH (or $LIQUIBASE_BIN), otherwise the official Docker image.
// The repository root is the search path, so FILENAME in the ledger is always db/changelog/….
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const CHANGELOG = 'db/changelog/db.changelog-master.yaml'
// 4.x is the last Liquibase line under the Apache License with the JDBC drivers bundled
export const IMAGE = process.env.LIQUIBASE_IMAGE ?? 'liquibase/liquibase:4.33'

function local() {
  const bin = process.env.LIQUIBASE_BIN ?? (process.platform === 'win32' ? 'liquibase.bat' : 'liquibase')
  const probe = spawnSync(`${bin} --version`, { encoding: 'utf8', shell: true, stdio: 'ignore' })
  return probe.status === 0 ? bin : null
}

/**
 * liquibase <args>. `args` may use {root} for the repository root and {tmp} for a scratch folder;
 * both are mapped into the container when Docker is used.
 */
export function liquibase(args, { tmp, capture = false } = {}) {
  const bin = local()
  let cmd, argv
  if (bin) {
    cmd = bin
    argv = args.map((a) => a.replaceAll('{root}', ROOT).replaceAll('{tmp}', tmp ?? ''))
  } else {
    cmd = 'docker'
    const net = process.env.LIQUIBASE_DOCKER_NETWORK ? ['--network', process.env.LIQUIBASE_DOCKER_NETWORK] : ['--network', 'host']
    argv = ['run', '--rm', ...net, '-v', `${ROOT}:/work`, ...(tmp ? ['-v', `${tmp}:/scratch`] : []), IMAGE, ...args.map((a) => a.replaceAll('{root}', '/work').replaceAll('{tmp}', '/scratch'))]
  }
  const r = spawnSync(cmd, argv, { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell: process.platform === 'win32' && cmd !== 'docker', maxBuffer: 64 * 1024 * 1024 })
  if (r.error) throw r.error
  if (r.status !== 0) {
    if (capture) process.stderr.write(r.stderr ?? '')
    throw new Error(`liquibase ${args[args.length - 1]} exited with ${r.status}`)
  }
  return r.stdout ?? ''
}

// `node scripts/db/liquibase.mjs <command> [...]` against $DATABASE_URL (postgres:// or mysql://)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { jdbc } = await import('./jdbc.mjs')
  // LIQUIBASE_DATABASE_URL: the same database as seen from Liquibase, when that differs (Liquibase
  // in Docker reaches a database on this machine as host.docker.internal, not localhost)
  const url = process.env.LIQUIBASE_DATABASE_URL ?? process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const conn = jdbc(url)
  liquibase([
    '--search-path={root}',
    `--changelog-file=${CHANGELOG}`,
    `--url=${conn.url}`,
    ...(conn.username ? [`--username=${conn.username}`] : []),
    ...(conn.password ? [`--password=${conn.password}`] : []),
    ...process.argv.slice(2),
  ])
}
