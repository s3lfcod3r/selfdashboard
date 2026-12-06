import 'server-only'
import net from 'net'
import { lookup as dnsLookup } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { Agent } from 'undici'
import { assertUpstreamHostUp, noteUpstreamError, noteUpstreamOk } from '../upstreamHealth'

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.google',
  'instance-data',
])

/** Parse an IPv4 literal into its four octets (null if not IPv4). */
function ipv4Octets(ip: string): number[] | null {
  if (!net.isIPv4(ip)) return null
  return ip.split('.').map(Number)
}

/** Hex pair "7f00:1" → "127.0.0.1" (null if the tail is not exactly two hextets). */
function hexPairToIpv4(rest: string): string | null {
  if (net.isIPv4(rest)) return rest
  const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (!hex) return null
  const hi = parseInt(hex[1], 16)
  const lo = parseInt(hex[2], 16)
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
}

/**
 * The IPv4 address hidden inside an IPv6 literal, or null:
 * IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::a.b.c.d).
 * The URL parser normalizes the dotted tail to hex, so both forms are handled.
 */
function embeddedIpv4(normalizedV6: string): string | null {
  for (const prefix of ['::ffff:', '64:ff9b::', '::']) {
    if (normalizedV6.startsWith(prefix)) {
      const v4 = hexPairToIpv4(normalizedV6.slice(prefix.length))
      if (v4) return v4
    }
  }
  return null
}

/** Loopback, "this host", link-local/metadata, multicast/broadcast — never a valid target. */
function isAlwaysBlockedIp(ip: string): boolean {
  const o = ipv4Octets(ip)
  if (o) {
    const [a, b] = o
    if (a === 0 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a >= 224) return true // multicast, reserved, broadcast
    return false
  }
  if (net.isIPv6(ip)) {
    const v6 = ip.toLowerCase()
    if (v6 === '::' || v6 === '::1') return true
    if (/^fe[89ab]/.test(v6)) return true // link-local fe80::/10
    if (v6.startsWith('ff')) return true // multicast
    if (v6.startsWith('fc') || v6.startsWith('fd')) return true // unique local
    const embedded = embeddedIpv4(v6)
    if (embedded) return isAlwaysBlockedIp(embedded)
  }
  return false
}

/** Private / home-network ranges (blocked unless SELFDASHBOARD_ALLOW_PRIVATE_URLS=1). */
function isPrivateLanIp(ip: string): boolean {
  let o = ipv4Octets(ip)
  if (!o && net.isIPv6(ip)) {
    const embedded = embeddedIpv4(ip.toLowerCase())
    o = embedded ? ipv4Octets(embedded) : null
  }
  if (!o) return false
  const [a, b] = o
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT / Tailscale
  if (a === 198 && (b === 18 || b === 19)) return true // benchmark nets
  return false
}

function isTruthyEnv(v: string | undefined): boolean {
  const s = v?.trim().toLowerCase()
  return s === '1' || s === 'true' || s === 'yes'
}

/**
 * Opt-OUT SSRF policy for private LAN IPs (10/8, 172.16/12, 192.168/16, 100.64/10).
 *
 * Default: private IPs are BLOCKED — a user-supplied URL pointing at an internal
 * host is treated as an SSRF attempt. Homelab admins who deliberately bind
 * internal services (Pi-hole, AdGuard, Home Assistant, NAS, LAN-CalDAV …)
 * re-enable private access explicitly with
 *   SELFDASHBOARD_ALLOW_PRIVATE_URLS=1
 */
function blockPrivateLanUrls(): boolean {
  return !isTruthyEnv(process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS)
}

/** Reason string if this resolved/literal IP must not be contacted, else null. */
export function ipBlockReason(ip: string): string | null {
  if (isAlwaysBlockedIp(ip)) return 'blocked_ip'
  if (blockPrivateLanUrls() && isPrivateLanIp(ip)) return 'private_ip_blocked'
  return null
}

export class UnsafeOutboundUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeOutboundUrlError'
  }
}

function hostOf(u: URL): string {
  return u.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
}

export function assertSafeOutboundUrl(urlStr: string): void {
  let u: URL
  try {
    u = new URL(urlStr)
  } catch {
    throw new UnsafeOutboundUrlError('invalid_url')
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new UnsafeOutboundUrlError('unsupported_protocol')
  }

  const host = hostOf(u).replace(/\.$/, '')
  if (!host) throw new UnsafeOutboundUrlError('missing_host')
  if (BLOCKED_HOSTNAMES.has(host)) throw new UnsafeOutboundUrlError('blocked_host')
  if (host.endsWith('.local') || host.endsWith('.internal')) {
    throw new UnsafeOutboundUrlError('blocked_host')
  }

  if (net.isIP(host)) {
    const reason = ipBlockReason(host)
    if (reason) throw new UnsafeOutboundUrlError(reason)
    return
  }

  if (host.endsWith('.localhost')) throw new UnsafeOutboundUrlError('blocked_host')
}

/**
 * Static checks + DNS resolution: every address the hostname resolves to must
 * pass the IP blocklist. Closes the "evil.example.com → 127.0.0.1" bypass.
 * DNS rebinding (answer changes between this check and connect) is closed by
 * {@link ssrfGuardedLookup}, which re-checks the address actually dialed.
 */
export async function assertSafeOutboundUrlResolved(urlStr: string): Promise<void> {
  assertSafeOutboundUrl(urlStr)
  const host = hostOf(new URL(urlStr))
  if (net.isIP(host)) return // literal IP already checked above

  let addrs: Array<{ address: string }>
  try {
    addrs = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw new UnsafeOutboundUrlError('dns_lookup_failed')
  }
  if (addrs.length === 0) throw new UnsafeOutboundUrlError('dns_lookup_failed')
  for (const { address } of addrs) {
    const reason = ipBlockReason(address)
    if (reason) throw new UnsafeOutboundUrlError(reason === 'blocked_ip' ? 'blocked_ip_resolved' : reason)
  }
}

type LookupCallback = (err: Error | null, address?: unknown, family?: number) => void

/**
 * Drop-in replacement for dns.lookup used by the socket that really connects
 * (http.Agent / undici connect). Rejects if ANY resolved address is blocked, so
 * a rebinding DNS server cannot swap in 127.0.0.1 after the pre-check.
 */
export function ssrfGuardedLookup(hostname: string, options: unknown, callback?: LookupCallback): void {
  let cb = callback as LookupCallback
  let opts: Record<string, unknown> = {}
  if (typeof options === 'function') cb = options as LookupCallback
  else if (typeof options === 'number') opts = { family: options }
  else if (options && typeof options === 'object') opts = options as Record<string, unknown>

  dnsLookup(hostname, { ...opts, all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err)
    const list = (addrs ?? []) as Array<{ address: string; family: number }>
    if (list.length === 0) return cb(new UnsafeOutboundUrlError('dns_lookup_failed'))
    for (const a of list) {
      const reason = ipBlockReason(a.address)
      if (reason) return cb(new UnsafeOutboundUrlError(reason === 'blocked_ip' ? 'blocked_ip_resolved' : reason))
    }
    if (opts.all) return cb(null, list)
    cb(null, list[0].address, list[0].family)
  })
}

/** Headers that must never follow a redirect to a different origin. */
const CREDENTIAL_HEADER_RE = /auth|token|key|secret|pass|cookie|session|csrf|sid/i

function withoutCredentialHeaders(headers: HeadersInit | undefined): Headers {
  const h = new Headers(headers)
  const names: string[] = []
  h.forEach((_v, name) => names.push(name))
  for (const name of names) if (CREDENTIAL_HEADER_RE.test(name)) h.delete(name)
  return h
}

export async function fetchWithSsrfGuard(
  urlStr: string,
  init?: RequestInit,
  maxRedirects = 5,
): Promise<Response> {
  assertUpstreamHostUp(urlStr)
  await assertSafeOutboundUrlResolved(urlStr)
  let current = urlStr
  let reqInit: RequestInit = { ...init }
  const dispatcher = ssrfDispatcher()

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let resp: Response
    try {
      resp = await fetch(current, {
        ...reqInit,
        redirect: 'manual',
        ...(dispatcher ? { dispatcher } : {}),
      } as RequestInit)
    } catch (e) {
      noteUpstreamError(current, e)
      throw e
    }
    noteUpstreamOk(current)
    if (resp.status < 300 || resp.status >= 400) return resp

    const location = resp.headers.get('location')
    if (!location) return resp
    const next = new URL(location, current)
    await assertSafeOutboundUrlResolved(next.href)

    // Credentials stay with the origin they were meant for.
    if (next.origin !== new URL(current).origin) {
      reqInit = { ...reqInit, headers: withoutCredentialHeaders(reqInit.headers) }
    }
    // 303 always, 301/302 for POST: browsers continue with GET and no body.
    const method = (reqInit.method ?? 'GET').toUpperCase()
    if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method === 'POST')) {
      reqInit = { ...reqInit, method: 'GET', body: undefined }
    }
    current = next.href
  }

  throw new UnsafeOutboundUrlError('too_many_redirects')
}

let cachedDispatcher: Agent | null | undefined

/**
 * undici dispatcher whose sockets resolve through {@link ssrfGuardedLookup}, so the
 * address that is actually dialed is re-validated (DNS-rebinding guard).
 * Falls back to null (pre-check only) if the dispatcher cannot be created.
 */
export function ssrfDispatcher(): Agent | null {
  if (cachedDispatcher !== undefined) return cachedDispatcher
  try {
    cachedDispatcher = new Agent({ connect: { lookup: ssrfGuardedLookup as never } })
  } catch {
    cachedDispatcher = null
  }
  return cachedDispatcher
}

// Brücke für gebündelte Plugin-Server (plugins-pack/_shared/ssrf.ts): die können
// undici nicht selbst importieren und holen sich den Dispatcher hier ab.
;(globalThis as Record<string, unknown>).__selfDashboardSsrf = { dispatcher: ssrfDispatcher }
