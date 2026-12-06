import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'

vi.mock('node:dns', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, default: actual, lookup: vi.fn() }
})

vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    default: actual,
    lookup: vi.fn(),
  }
})

import {
  assertSafeOutboundUrl,
  assertSafeOutboundUrlResolved,
  ssrfGuardedLookup,
  UnsafeOutboundUrlError,
} from './ssrf'
import { lookup } from 'node:dns/promises'
import * as dnsCallback from 'node:dns'

describe('assertSafeOutboundUrl (static)', () => {
  it('lässt http/https durch', () => {
    expect(() => assertSafeOutboundUrl('http://example.com')).not.toThrow()
    expect(() => assertSafeOutboundUrl('https://example.com/path?q=1')).not.toThrow()
  })

  it('blockt unsupported protocols', () => {
    expect(() => assertSafeOutboundUrl('ftp://example.com')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('file:///etc/passwd')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt loopback IPs (127.x, ::1)', () => {
    expect(() => assertSafeOutboundUrl('http://127.0.0.1:8080')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://127.1.2.3')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://[::1]:8080')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt link-local (169.254.x, fe80:) und 0.x', () => {
    expect(() => assertSafeOutboundUrl('http://169.254.169.254')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://[fe80::1]:8080')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://0.0.0.0')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt .local / .internal Hostnames', () => {
    expect(() => assertSafeOutboundUrl('http://host.local')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://host.internal')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt .localhost Suffix', () => {
    expect(() => assertSafeOutboundUrl('http://foo.localhost')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt metadata-hostnames', () => {
    expect(() => assertSafeOutboundUrl('http://metadata.google.internal')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://instance-data')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt IPv4-mapped IPv6 mit eingebettetem loopback (hex)', () => {
    expect(() => assertSafeOutboundUrl('http://[::ffff:7f00:1]:8080')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt IPv4-mapped IPv6 mit eingebettetem loopback (dotted)', () => {
    expect(() => assertSafeOutboundUrl('http://[::ffff:127.0.0.1]:8080')).toThrow(UnsafeOutboundUrlError)
  })

  it('lässt öffentliche IPs durch', () => {
    expect(() => assertSafeOutboundUrl('http://8.8.8.8')).not.toThrow()
    expect(() => assertSafeOutboundUrl('http://93.184.216.34')).not.toThrow()
  })

  it('blockt private LAN IPs (10/8, 172.16/12, 192.168/16)', () => {
    expect(() => assertSafeOutboundUrl('http://10.0.0.1')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://172.16.5.5')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://192.168.1.1')).toThrow(UnsafeOutboundUrlError)
  })

  it('lässt private IPs durch wenn SELFDASHBOARD_ALLOW_PRIVATE_URLS=1', () => {
    const old = process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS
    process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS = '1'
    try {
      expect(() => assertSafeOutboundUrl('http://10.0.0.1')).not.toThrow()
      expect(() => assertSafeOutboundUrl('http://192.168.1.1')).not.toThrow()
    } finally {
      process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS = old
    }
  })
})

describe('assertSafeOutboundUrlResolved (DNS)', () => {
  beforeEach(() => {
    (lookup as Mock).mockClear()
  })

  it('blockt wenn DNS auf loopback auflöst', async () => {
    (lookup as Mock).mockResolvedValue([{ address: '127.0.0.1' }])
    await expect(
      assertSafeOutboundUrlResolved('http://example.com'),
    ).rejects.toThrow(UnsafeOutboundUrlError)
  })

  it('blockt wenn DNS auf private IP auflöst', async () => {
    (lookup as Mock).mockResolvedValue([{ address: '10.0.0.1' }])
    await expect(
      assertSafeOutboundUrlResolved('http://example.com'),
    ).rejects.toThrow(UnsafeOutboundUrlError)
  })

  it('blockt wenn DNS fehlschlägt', async () => {
    (lookup as Mock).mockRejectedValue(new Error('ENOTFOUND'))
    await expect(
      assertSafeOutboundUrlResolved('http://example.com'),
    ).rejects.toThrow(UnsafeOutboundUrlError)
  })

  it('lässt durch wenn DNS auf öffentliche IP auflöst', async () => {
    (lookup as Mock).mockResolvedValue([{ address: '93.184.216.34' }])
    await expect(
      assertSafeOutboundUrlResolved('http://example.com'),
    ).resolves.not.toThrow()
  })

  it('blockt wenn eine der auflösenden IPs blockiert ist', async () => {
    (lookup as Mock).mockResolvedValue([{ address: '93.184.216.34' }, { address: '127.0.0.1' }])
    await expect(
      assertSafeOutboundUrlResolved('http://example.com'),
    ).rejects.toThrow(UnsafeOutboundUrlError)
  })

  it('spricht literal IPs nicht erneut ab (keine DNS-Lookup)', async () => {
    (lookup as Mock).mockResolvedValue([{ address: '93.184.216.34' }])
    await expect(
      assertSafeOutboundUrlResolved('http://8.8.8.8'),
    ).resolves.not.toThrow()
    expect(lookup).not.toHaveBeenCalled()
  })
})

describe('SSRF-Lücken aus dem Review 12/2026', () => {
  it('blockt [::] (unspezifiziert = eigener Host)', () => {
    expect(() => assertSafeOutboundUrl('http://[::]:3000/')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt IPv4-kompatible und NAT64-Adressen mit loopback', () => {
    expect(() => assertSafeOutboundUrl('http://[::127.0.0.1]/')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://[64:ff9b::127.0.0.1]/')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt Dezimal-/Hex-Schreibweisen von 127.0.0.1', () => {
    expect(() => assertSafeOutboundUrl('http://2130706433/')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://0x7f.1/')).toThrow(UnsafeOutboundUrlError)
  })

  it('blockt Multicast/Broadcast und localhost mit Punkt am Ende', () => {
    expect(() => assertSafeOutboundUrl('http://224.0.0.1/')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://255.255.255.255/')).toThrow(UnsafeOutboundUrlError)
    expect(() => assertSafeOutboundUrl('http://localhost./')).toThrow(UnsafeOutboundUrlError)
  })

  it('behandelt 100.64/10 (VPN/CGNAT) wie LAN: gesperrt, mit Freigabe erlaubt', () => {
    expect(() => assertSafeOutboundUrl('http://100.100.1.1/')).toThrow(UnsafeOutboundUrlError)
    const old = process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS
    process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS = '1'
    try {
      expect(() => assertSafeOutboundUrl('http://100.100.1.1/')).not.toThrow()
      expect(() => assertSafeOutboundUrl('http://[::ffff:192.168.1.2]/')).not.toThrow()
      // loopback bleibt auch mit Freigabe gesperrt
      expect(() => assertSafeOutboundUrl('http://127.0.0.1/')).toThrow(UnsafeOutboundUrlError)
    } finally {
      process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS = old
    }
  })
})

describe('ssrfGuardedLookup (DNS-Rebinding)', () => {
  const resolveWith = (addrs: Array<{ address: string; family: number }>) =>
    (dnsCallback.lookup as unknown as Mock).mockImplementation(((
      _h: string,
      _o: unknown,
      cb: (e: Error | null, a: unknown) => void,
    ) => cb(null, addrs)) as never)

  it('verweigert die Verbindung, wenn der echte Lookup auf loopback zeigt', async () => {
    resolveWith([{ address: '127.0.0.1', family: 4 }])
    const err = await new Promise<Error | null>((res) => ssrfGuardedLookup('evil.example', {}, (e) => res(e)))
    expect(err).toBeInstanceOf(UnsafeOutboundUrlError)
  })

  it('liefert öffentliche Adressen im erwarteten Format', async () => {
    resolveWith([{ address: '93.184.216.34', family: 4 }])
    const single = await new Promise<unknown[]>((res) =>
      ssrfGuardedLookup('ok.example', {}, (e, a, f) => res([e, a, f])),
    )
    expect(single).toEqual([null, '93.184.216.34', 4])
    const all = await new Promise<unknown[]>((res) =>
      ssrfGuardedLookup('ok.example', { all: true }, (e, a) => res([e, a])),
    )
    expect(all[1]).toEqual([{ address: '93.184.216.34', family: 4 }])
  })
})
