// DATABASE_URL (postgres://… or mysql://… / mariadb://…) as the JDBC URL and credentials Liquibase wants.
export function jdbc(url) {
  const u = new URL(url.replace(/^postgresql:/, 'postgres:'))
  const user = decodeURIComponent(u.username)
  const password = decodeURIComponent(u.password)
  const host = u.hostname
  const db = u.pathname.replace(/^\//, '')
  if (u.protocol === 'postgres:') {
    return { dbms: 'postgresql', url: `jdbc:postgresql://${host}:${u.port || 5432}/${db}${u.search}`, username: user, password }
  }
  if (u.protocol === 'mysql:' || u.protocol === 'mariadb:') {
    return { dbms: 'mariadb', url: `jdbc:mariadb://${host}:${u.port || 3306}/${db}`, username: user, password }
  }
  throw new Error(`Liquibase runs against postgres:// or mysql:// databases, not ${u.protocol}`)
}
