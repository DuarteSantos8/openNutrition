/** Keep sign-in destinations local, including after URL path normalization. */
export function returnPath(value: string | null): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\t\r\n]/.test(value)) return '/'
  const url = new URL(value, 'https://local.invalid')
  return url.pathname.startsWith('//') ? '/' : url.pathname + url.search + url.hash
}
