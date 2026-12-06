import 'server-only'
import { NextResponse } from 'next/server'
import { loadKioskDashboardBundle } from '@/lib/kiosk/config'

/**
 * Kiosk-Anfragen dürfen Plugin-Server nur auf die Ziele schicken, die der
 * Besitzer in den Kiosk-Kacheln gespeichert hat.
 *
 * Hintergrund: Der Kiosk (ggf. ohne Passwort) bekommt die versiegelten
 * Zugangsdaten der Kacheln. Viele Plugin-Server nehmen Ziel-Adresse und
 * versiegeltes Passwort aus der Anfrage und entschlüsseln es für jedes Ziel.
 * Ohne diese Prüfung könnte ein Kiosk-Betrachter „Token + eigener Server“
 * schicken und das Passwort abgreifen. Normale Logins sind nicht betroffen
 * (die verfügen nur über ihre eigenen Geheimnisse).
 */

const TARGET_KEY_RE = /^(url|baseurl|base|host|server|endpoint|apiurl)$/i
const URL_VALUE_RE = /^(https?|wss?):\/\//i
const MAX_DEPTH = 4

function normalizeTarget(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^(https?|wss?):\/\//, '')
    .replace(/\/+$/, '')
}

function addAllowed(set: Set<string>, value: string): void {
  const v = value.trim()
  if (!v) return
  set.add(normalizeTarget(v))
  try {
    const u = new URL(URL_VALUE_RE.test(v) ? v : `http://${v}`)
    set.add(u.host.toLowerCase())
    set.add(u.hostname.toLowerCase().replace(/^\[|\]$/g, ''))
  } catch {
    /* kein URL-Wert */
  }
}

function collectStrings(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > MAX_DEPTH || value === null || value === undefined) return
  if (typeof value === 'string') {
    addAllowed(out, value)
    return
  }
  if (Array.isArray(value)) {
    for (const v of value) collectStrings(v, out, depth + 1)
    return
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectStrings(v, out, depth + 1)
  }
}

/** Ziel-Werte einer Anfrage: bekannte Ziel-Felder und alles, was wie eine URL aussieht. */
export function collectRequestTargets(value: unknown, out: string[] = [], depth = 0, key = ''): string[] {
  if (depth > MAX_DEPTH || value === null || value === undefined) return out
  if (typeof value === 'string') {
    const v = value.trim()
    if (v && (TARGET_KEY_RE.test(key) || URL_VALUE_RE.test(v))) out.push(v)
    return out
  }
  if (Array.isArray(value)) {
    for (const v of value) collectRequestTargets(v, out, depth + 1, key)
    return out
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      collectRequestTargets(v, out, depth + 1, k)
    }
  }
  return out
}

export function isTargetAllowed(target: string, allowed: Set<string>): boolean {
  const n = normalizeTarget(target)
  if (!n) return true
  if (allowed.has(n)) return true
  // Pfade unterhalb einer erlaubten Basis-Adresse sind ok (z. B. …/api/stats).
  for (const base of allowed) {
    if (base && n.startsWith(`${base}/`)) return true
  }
  // Gleiches Gerät (Host[:Port]) wie in einer Kachel eingetragen.
  try {
    const u = new URL(URL_VALUE_RE.test(target) ? target : `http://${target}`)
    return allowed.has(u.host.toLowerCase())
  } catch {
    return false
  }
}

/** Erlaubte Ziele = alle Konfigurationswerte der Kiosk-Kacheln dieses Plugins. */
async function allowedTargetsForKiosk(pluginId: string): Promise<Set<string>> {
  const allowed = new Set<string>()
  const { state } = await loadKioskDashboardBundle()
  for (const dashboard of state?.dashboards ?? []) {
    for (const p of dashboard.plugins ?? []) {
      if (p.pluginId === pluginId) collectStrings((p as { config?: unknown }).config, allowed)
    }
  }
  return allowed
}

/**
 * Prüft eine Kiosk-Anfrage an /api/plugins/<id>/…. Liefert eine 403-Antwort,
 * wenn ein Ziel nicht aus den Kiosk-Kacheln stammt, sonst null.
 * `bodyText` ist der bereits gelesene Request-Body (leer bei GET).
 */
export async function checkKioskPluginTargets(
  req: Request,
  pluginId: string,
  bodyText: string,
): Promise<NextResponse | null> {
  const targets: string[] = []
  const url = new URL(req.url)
  for (const [k, v] of url.searchParams) collectRequestTargets(v, targets, 0, k)
  if (bodyText) {
    try {
      collectRequestTargets(JSON.parse(bodyText), targets)
    } catch {
      /* kein JSON – Formulardaten o. ä. enthalten keine Ziel-Felder */
    }
  }
  if (targets.length === 0) return null

  const allowed = await allowedTargetsForKiosk(pluginId)
  const bad = targets.find((t) => !isTargetAllowed(t, allowed))
  if (!bad) return null
  return NextResponse.json({ error: 'kiosk_target_not_allowed', pluginId }, { status: 403 })
}
