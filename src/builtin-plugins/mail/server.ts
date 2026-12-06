import { requireFullAdmin } from '@/lib/auth/guard'
import type { PluginServerContext } from '@/lib/pluginServerRegistry'
import {
  handleMailMarkAllRead,
  handleMailResetCache,
  handleMailSettingsGet,
  handleMailSettingsPut,
  handleMailStatus,
  handleMailTest,
  handleMailUnreadPreview,
} from './lib/httpHandlers'

export const dynamic = 'force-dynamic'

export async function mailServerHandler(ctx: PluginServerContext): Promise<Response> {
  const [segment] = ctx.path
  const method = ctx.request.method.toUpperCase()

  if (segment === 'status' || ctx.path.length === 0) {
    if (method === 'GET') return handleMailStatus(ctx.request)
  }

  // Mail ist EIN gemeinsames Postfach für die ganze Instanz: Einstellungen ändern,
  // Verbindungstest und Aktionen am Postfach nur für Admins (mit MFA). Sonst könnte
  // ein Nutzer mit Mail-Recht die Server-Adresse umbiegen und das gespeicherte
  // Passwort/Token an sich schicken lassen.
  const isAdminAction =
    (segment === 'settings' && method === 'PUT') ||
    (segment === 'test' && method === 'POST') ||
    (segment === 'mark-all-read' && method === 'POST') ||
    (segment === 'reset-cache' && method === 'POST')
  if (isAdminAction) {
    const auth = requireFullAdmin(ctx.request)
    // instanceof Response (nicht NextResponse): im Volume-Bundle ist NextResponse
    // eine andere Klasse als die, die der Host-Guard zurückgibt.
    if (auth instanceof Response) return auth
  }

  if (segment === 'settings') {
    if (method === 'GET') return handleMailSettingsGet()
    if (method === 'PUT') return handleMailSettingsPut(ctx.request)
  }

  if (segment === 'test' && method === 'POST') {
    return handleMailTest(ctx.request)
  }

  if (segment === 'unread-preview' && method === 'POST') {
    return handleMailUnreadPreview(ctx.request)
  }

  if (segment === 'mark-all-read' && method === 'POST') {
    return handleMailMarkAllRead(ctx.request)
  }

  if (segment === 'reset-cache' && method === 'POST') {
    return handleMailResetCache()
  }

  return Response.json(
    { error: 'not_found', pluginId: ctx.pluginId, path: ctx.path.join('/') },
    { status: 404 },
  )
}

export default mailServerHandler
