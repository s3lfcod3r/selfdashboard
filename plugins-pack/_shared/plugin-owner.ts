/**
 * Wem gehört eine Plugin-Anfrage? Die Host-Middleware setzt `x-sd-user-id` /
 * `x-sd-role` / `x-sd-kiosk` (vom Client nicht fälschbar, siehe src/middleware.ts).
 * Für die Kiosk-Ansicht ist das der Kiosk-Besitzer (immer ein Admin).
 */
import { createHash } from 'node:crypto'
import { access, rename } from 'node:fs/promises'

export type RequestOwner = {
  /** Nutzer-Id ('' wenn unbekannt, z. B. Dev-Modus ohne Login) */
  userId: string
  /** Admin oder Kiosk-Besitzer: darf alte, noch nicht zugeordnete Ablagen übernehmen */
  mayAdoptLegacy: boolean
}

export function requestOwner(req: Request): RequestOwner {
  const userId = (req.headers.get('x-sd-user-id') ?? '').trim()
  const role = (req.headers.get('x-sd-role') ?? '').trim()
  const kiosk = req.headers.get('x-sd-kiosk') === '1'
  return { userId, mayAdoptLegacy: !userId || role === 'admin' || kiosk }
}

/** Ablage-Schlüssel, der Nutzer + nicht-geheime Kennung (Client-ID …) bindet. */
export function ownedKey(owner: RequestOwner, id: string): string {
  return createHash('sha256').update(`${owner.userId}\0${id}`).digest('hex').slice(0, 24)
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/**
 * Liefert den nutzergebundenen Schlüssel. Gibt es nur die alte (nicht
 * nutzergebundene) Ablage, übernimmt sie ein Admin/Kiosk-Besitzer einmalig –
 * so bleibt die bestehende Anmeldung erhalten, andere Nutzer kommen nicht dran.
 */
export async function resolveOwnedKey(
  owner: RequestOwner,
  id: string,
  legacyKey: string,
  pathForKey: (key: string) => string,
): Promise<string> {
  const key = ownedKey(owner, id)
  if (!owner.mayAdoptLegacy) return key
  const newPath = pathForKey(key)
  if (await exists(newPath)) return key
  const oldPath = pathForKey(legacyKey)
  if (await exists(oldPath)) {
    try {
      await rename(oldPath, newPath)
    } catch {
      /* parallel übernommen – egal */
    }
  }
  return key
}
