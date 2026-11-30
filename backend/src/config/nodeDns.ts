import dns from 'node:dns'

function hostOf(entry: string): string {
  if (entry.startsWith('[')) {
    const end = entry.indexOf(']')
    return end > 0 ? entry.slice(1, end) : entry
  }
  const ipv4 = entry.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/)
  return ipv4 ? ipv4[1] : entry
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === '::1'
}

/** Windows often gives Node only 127.0.0.1, which breaks MongoDB Atlas SRV lookups. */
export function applyNodeDnsFallback(): void {
  const servers = dns.getServers()
  const loopbackOnly =
    servers.length === 0 || servers.every((entry) => isLoopback(hostOf(entry)))
  if (!loopbackOnly) return

  dns.setServers(['1.1.1.1', '8.8.8.8'])
  console.warn(
    '[dns] Node DNS pointed only at loopback; using 1.1.1.1 and 8.8.8.8 for MongoDB SRV lookups.',
  )
}
