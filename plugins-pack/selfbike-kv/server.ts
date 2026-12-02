import { logPluginApiFailure } from '../_shared/log'
import { fetchWithSsrfGuard, UnsafeOutboundUrlError } from '../_shared/ssrf'
import type { PluginServerContext } from '../_shared/plugin-server-types'

// Proxy zum SelfBike-Worker: Der Browser ruft nur diesen Serverteil auf, der Admin-Schlüssel
// wird serverseitig an den Worker gehängt (/usage?k=…). Der Worker rechnet nur und schreibt
// nichts – diese Kachel kostet also selbst praktisch keine KV-Quota.

const PLUGIN_ID = 'selfbike-kv'
const TIMEOUT_MS = 8000
const DEFAULT_BASE = 'https://bike-list.s3lfcod3r.workers.dev'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

async function handle(request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  let base = DEFAULT_BASE
  let key = ''
  try {
    const body = (await request.json()) as { base?: unknown; key?: unknown }
    if (typeof body.base === 'string' && body.base.trim()) base = body.base.trim()
    key = typeof body.key === 'string' ? body.key.trim() : ''
  } catch {
    return json({ error: 'invalid_body' }, 400)
  }
  if (!key) return json({ error: 'missing_key' }, 400)

  let target: URL
  try {
    target = new URL(base.replace(/\/+$/, '') + '/usage')
  } catch {
    return json({ error: 'bad_base' }, 400)
  }
  if (target.protocol !== 'https:') return json({ error: 'https_required' }, 400)
  target.searchParams.set('k', key)

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetchWithSsrfGuard(target.toString(), { headers: { Accept: 'application/json' }, signal: ctrl.signal })
    if (res.status === 403) return json({ error: 'forbidden' }, 403)
    if (!res.ok) return json({ error: 'upstream_status', status: res.status }, 502)
    return json((await res.json()) as unknown)
  } catch (err) {
    if (err instanceof UnsafeOutboundUrlError) return json({ error: 'unsafe_url', detail: err.message }, 400)
    const message = err instanceof Error ? err.message : String(err)
    await logPluginApiFailure(PLUGIN_ID, 'fetch-usage', message)
    return json({ error: 'unreachable' }, 502)
  } finally {
    clearTimeout(timer)
  }
}

export default function selfbikeKvServerHandler(ctx: PluginServerContext): Promise<Response> {
  return handle(ctx.request)
}
