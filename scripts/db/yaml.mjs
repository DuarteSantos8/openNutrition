// A small YAML writer for the changelogs this repo generates (plain maps, lists and scalars).
// Strings are quoted whenever they could be read as something else.

const PLAIN = /^[A-Za-z_][\w .,/()-]*$/
const RESERVED = /^(true|false|yes|no|on|off|null|~)$/i

function scalar(v) {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'boolean' || typeof v === 'number') return String(v)
  const s = String(v)
  if (PLAIN.test(s) && !RESERVED.test(s) && !s.endsWith(' ')) return s
  return "'" + s.replace(/'/g, "''") + "'"
}

function block(s, indent) {
  const pad = ' '.repeat(indent)
  return '|-\n' + s.split('\n').map((l) => (l ? pad + l : '')).join('\n')
}

function emit(v, indent) {
  const pad = ' '.repeat(indent)
  if (Array.isArray(v)) {
    if (!v.length) return ' []'
    return '\n' + v.map((item) => {
      const body = emit(item, indent + 2)
      return `${pad}-${body.startsWith('\n') ? ' ' + body.trimStart() : body}`
    }).join('\n')
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined)
    if (!entries.length) return ' {}'
    return '\n' + entries.map(([k, x]) => `${pad}${k}:${emit(x, indent + 2)}`).join('\n')
  }
  if (typeof v === 'string' && v.includes('\n')) return ' ' + block(v, indent)
  return ' ' + scalar(v)
}

export function toYaml(doc) {
  return emit(doc, 0).trimStart() + '\n'
}
