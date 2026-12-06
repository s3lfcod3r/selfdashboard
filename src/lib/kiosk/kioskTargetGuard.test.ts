import { describe, it, expect, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/kiosk/config', () => ({ loadKioskDashboardBundle: vi.fn() }))

import { collectRequestTargets, isTargetAllowed } from './kioskTargetGuard'

const allowedFrom = (...values: string[]) => {
  const set = new Set<string>()
  for (const v of values) {
    const n = v.trim().toLowerCase().replace(/^(https?|wss?):\/\//, '').replace(/\/+$/, '')
    set.add(n)
    try {
      const u = new URL(/^https?:\/\//i.test(v) ? v : `http://${v}`)
      set.add(u.host.toLowerCase())
      set.add(u.hostname.toLowerCase())
    } catch {
      /* ignore */
    }
  }
  return set
}

describe('kioskTargetGuard', () => {
  it('findet Ziel-Felder und URL-Werte in der Anfrage', () => {
    const t = collectRequestTargets({
      url: 'http://192.168.1.5',
      password: 'sdsec1:abc',
      servers: [{ url: 'http://10.0.0.2:1234' }],
      address: 'LEQ123:1',
    })
    expect(t).toEqual(['http://192.168.1.5', 'http://10.0.0.2:1234'])
  })

  it('erlaubt das gespeicherte Ziel, auch mit anderem Schema/Pfad darunter', () => {
    const allowed = allowedFrom('http://192.168.1.5:8123')
    expect(isTargetAllowed('http://192.168.1.5:8123', allowed)).toBe(true)
    expect(isTargetAllowed('https://192.168.1.5:8123/', allowed)).toBe(true)
    expect(isTargetAllowed('http://192.168.1.5:8123/api/states', allowed)).toBe(true)
    expect(isTargetAllowed('192.168.1.5', allowed)).toBe(true)
  })

  it('blockt fremde Ziele', () => {
    const allowed = allowedFrom('http://192.168.1.5:8123')
    expect(isTargetAllowed('https://evil.example.com', allowed)).toBe(false)
    expect(isTargetAllowed('http://192.168.1.5.evil.com/', allowed)).toBe(false)
    expect(isTargetAllowed('http://192.168.1.6:8123', allowed)).toBe(false)
  })
})
