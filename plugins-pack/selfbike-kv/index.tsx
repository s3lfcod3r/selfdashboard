'use client'

import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { usePluginLocale } from '@/lib/pluginLocale'
import { usePollingActive } from '@/hooks/usePollingActive'
import type { PluginComponent, PluginMeta, PluginSettingsProps, PluginWidgetProps } from '@/types'

// ---------------------------------------------------------------------------
// Model – so liefert es der Worker unter GET /usage?k=…
// ---------------------------------------------------------------------------

type Breakdown = { key: string; label: string; writes: number; hits: number }
type Usage = {
  ok: boolean
  date: string
  resetUtc: string
  estimated: boolean
  limit: { writes: number; reads: number }
  writes: { used: number; limit: number; pct: number }
  breakdown: Breakdown[]
  totals: { views: number; visits: number; visitsToday: number; reads: number }
  error?: string
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0)
const DEFAULT_BASE = 'https://bike-list.s3lfcod3r.workers.dev'

const TEAL = '#43d3ad'
const AMBER = '#f59e0b'
const RED = '#ef4444'
const ICE = '#9dbdd0'
// Seitenaufrufe vs. Auslesungen – zwei klar unterscheidbare Farben.
const C_VIEWS = '#1f7763'
const C_READS = '#00e5c8'
const segColor = (k: string): string => (k === 'views' ? C_VIEWS : k === 'reads' ? C_READS : '#4a5663')

function fmt(n: number, de: boolean): string {
  return Math.round(n).toLocaleString(de ? 'de-DE' : 'en-US')
}
function resetLabel(iso: string, de: boolean): string {
  try {
    const d = new Date(iso)
    const t = d.toLocaleTimeString(de ? 'de-DE' : 'en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    return (de ? 'Reset ' : 'Resets ') + t + ' UTC'
  } catch {
    return ''
  }
}

const zahlen: CSSProperties = { fontVariantNumeric: 'tabular-nums' }

// ---------------------------------------------------------------------------
// Widget
// ---------------------------------------------------------------------------

function Widget({ config }: PluginWidgetProps) {
  const { de } = usePluginLocale()
  const base = str(config.base) || DEFAULT_BASE
  const key = str(config.adminKey)
  const title = config.title === undefined ? 'SelfBike · KV' : str(config.title)
  const refreshMs = Math.max(30, num(config.refreshSeconds) || 120) * 1000

  const [data, setData] = useState<Usage | null>(null)
  const [error, setError] = useState('')
  const { ref, active } = usePollingActive()

  const load = useCallback(async () => {
    if (!key) return
    try {
      const res = await fetch('/api/plugins/selfbike-kv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base, key }),
      })
      const body = (await res.json()) as Usage
      if (!res.ok || body.error) {
        setError(body.error === 'forbidden' ? (de ? 'Schlüssel falsch' : 'Wrong key') : body.error || `HTTP ${res.status}`)
        return
      }
      setData(body)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [base, key, de])

  useEffect(() => {
    if (!active) return
    void load()
    const t = setInterval(() => void load(), refreshMs)
    return () => clearInterval(t)
  }, [load, refreshMs, active])

  const wrap: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8, height: '100%', overflow: 'auto', fontSize: 13 }

  if (!key) {
    return (
      <div style={wrap}>
        {title && <strong>{title}</strong>}
        <span style={{ opacity: 0.7 }}>
          {de ? 'Admin-Schlüssel in den Einstellungen eintragen.' : 'Set the admin key in the settings.'}
        </span>
      </div>
    )
  }

  const pct = data ? Math.min(100, Math.max(0, data.writes.pct)) : 0
  const barColor = pct >= 85 ? RED : pct >= 60 ? AMBER : TEAL
  const totalW = data ? Math.max(1, ...data.breakdown.map((b) => b.writes), 1) : 1
  const sumW = data ? data.breakdown.reduce((a, b) => a + b.writes, 0) : 0

  return (
    <div ref={ref} style={wrap}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        {title && <strong style={{ flex: 1 }}>{title}</strong>}
        {data && <span style={{ fontSize: 11, opacity: 0.6 }}>{resetLabel(data.resetUtc, de)}</span>}
      </div>

      {error && <span style={{ color: RED, fontSize: 12 }}>{de ? 'Nicht erreichbar' : 'Unreachable'}: {error}</span>}

      {data && (
        <>
          {/* Großanzeige: wie voll ist das Tageslimit der Schreibvorgänge */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 30, fontWeight: 800, color: barColor, lineHeight: 1, ...zahlen }}>{pct}%</span>
            <span style={{ fontSize: 12, opacity: 0.7, ...zahlen }}>
              {fmt(data.writes.used, de)} / {fmt(data.writes.limit, de)} {de ? 'Schreibvorgänge' : 'writes'}
            </span>
          </div>
          <div style={{ height: 8, borderRadius: 4, background: 'rgba(128,128,128,.18)', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: barColor, transition: 'width .3s' }} />
          </div>

          {/* Woran hängt's: Seitenaufrufe vs. Auslesungen */}
          <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.6, opacity: 0.45, marginTop: 2 }}>
            {de ? 'Woran es hängt (heute)' : 'What drives it (today)'}
          </div>
          <div style={{ display: 'flex', height: 14, borderRadius: 5, overflow: 'hidden', background: 'rgba(128,128,128,.14)' }}>
            {data.breakdown.map((b) => (
              <div key={b.key} style={{ flex: Math.max(0, b.writes), background: segColor(b.key) }} title={`${b.label}: ${fmt(b.writes, de)}`} />
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {data.breakdown.map((b) => {
              const share = sumW > 0 ? Math.round((b.writes / sumW) * 100) : 0
              return (
                <div key={b.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, ...zahlen }}>
                  <span style={{ width: 9, height: 9, borderRadius: 2, background: segColor(b.key), flex: 'none' }} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.label}</span>
                  <span style={{ color: ICE }}>{fmt(b.writes, de)}</span>
                  <span style={{ opacity: 0.45, width: 34, textAlign: 'right' }}>{share}%</span>
                </div>
              )
            })}
          </div>

          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 2, ...zahlen }}>
            {de ? 'heute' : 'today'}: {fmt(data.totals.visitsToday, de)} {de ? 'Besuche' : 'visits'}
            {' · '}
            {de ? 'gesamt' : 'total'}: {fmt(data.totals.reads, de)} {de ? 'Auslesungen' : 'reads'}
          </div>
          {data.estimated && (
            <div style={{ fontSize: 10, opacity: 0.4 }}>
              {de ? '≈ geschätzt aus eigenen Zählern' : '≈ estimated from own counters'}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const inp: CSSProperties = { width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid rgba(128,128,128,.4)', background: 'transparent', color: 'inherit' }

function Settings({ config, onChange }: PluginSettingsProps) {
  const { de } = usePluginLocale()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>
          {de ? 'Widget-Titel (leer = ausblenden)' : 'Widget title (empty = hidden)'}
        </label>
        <input style={inp} value={config.title === undefined ? 'SelfBike · KV' : str(config.title)} onChange={(e) => onChange('title', e.target.value)} />
      </div>
      <div>
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>{de ? 'Admin-Schlüssel' : 'Admin key'}</label>
        <input style={inp} type="password" value={str(config.adminKey)} placeholder="ADMIN_KEY" onChange={(e) => onChange('adminKey', e.target.value)} />
      </div>
      <div>
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>{de ? 'Worker-Adresse' : 'Worker URL'}</label>
        <input style={inp} value={str(config.base)} placeholder={DEFAULT_BASE} onChange={(e) => onChange('base', e.target.value)} />
      </div>
      <div>
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>{de ? 'Aktualisieren alle … Sekunden' : 'Refresh every … seconds'}</label>
        <input style={inp} type="number" min={30} value={num(config.refreshSeconds) || 120} onChange={(e) => onChange('refreshSeconds', Number(e.target.value))} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Meta + exports
// ---------------------------------------------------------------------------

export const meta: PluginMeta = {
  id: 'selfbike-kv',
  name: 'SelfBike KV-Verbrauch',
  description:
    'Zeigt, wie voll das tägliche Cloudflare-KV-Schreiblimit des SelfBike-Workers ist und woran es hängt: Seitenaufrufe gegen Auslesungen. Großanzeige in Prozent mit Ampelfarbe, Aufschlüsselung und Reset-Zeit. Braucht den Admin-Schlüssel; liest nur, schreibt nichts.',
  author: 'SelfDashboard',
  category: 'system',
  icon: '📊',
  version: '1.0.0',
  defaultLayout: { w: 3, h: 3, minW: 2, minH: 2 },
  configSchema: [
    { key: 'title', label: 'Widget-Titel', type: 'text', defaultValue: 'SelfBike · KV' },
    { key: 'adminKey', label: 'Admin-Schlüssel', type: 'password', defaultValue: '' },
    { key: 'base', label: 'Worker-Adresse', type: 'text', defaultValue: '' },
    { key: 'refreshSeconds', label: 'Aktualisierung (s)', type: 'number', defaultValue: 120 },
  ],
}

export const component: PluginComponent = {
  Widget,
  Settings,
}
