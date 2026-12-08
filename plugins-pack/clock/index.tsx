'use client'

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun, Sunrise, Sunset, type LucideIcon } from 'lucide-react'
import { usePluginLocale } from '@/lib/pluginLocale'
import { usePollingActive } from '@/hooks/usePollingActive'
import { useDashboardStore } from '@/lib/store'
import type { PluginComponent, PluginMeta, PluginSettingsProps, PluginWidgetProps } from '@/types'

/* Ansichten: classic = bisherige Uhr, info = Uhr + Infos + heutige Termine,
   band = flaches Kopfband mit Wetter, analog = Zifferblatt + digital. */
type Look = 'classic' | 'info' | 'band' | 'analog'
const LOOKS: Look[] = ['classic', 'info', 'band', 'analog']

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}
function nm(v: unknown, d: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : d
}
function lookOf(v: unknown): Look {
  return LOOKS.includes(v as Look) ? (v as Look) : 'classic'
}

/** Breite/Höhe des Inhalts — Callback-Ref, damit auch spät eingehängte Knoten gemessen werden. */
function useBoxSize(): [(el: HTMLDivElement | null) => void, { w: number; h: number }] {
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      setSize((p) => (Math.abs(p.w - r.width) < 1 && Math.abs(p.h - r.height) < 1 ? p : { w: r.width, h: r.height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, size]
}

/** ISO-Kalenderwoche. */
function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7)
}

/** Datum/Wochentag in der gewählten Zeitzone als Teile. */
function zoned(now: Date, tz: string | undefined): Date {
  if (!tz) return now
  try {
    const s = now.toLocaleString('en-US', { timeZone: tz, hour12: false })
    const d = new Date(s)
    return Number.isNaN(d.getTime()) ? now : d
  } catch {
    return now
  }
}

function weatherIcon(code: number, day: boolean): LucideIcon {
  if (code === 0 || code === 1) return day ? Sun : Moon
  if (code === 2) return day ? CloudSun : CloudMoon
  if (code === 3) return Cloud
  if (code === 45 || code === 48) return CloudFog
  if (code >= 51 && code <= 57) return CloudDrizzle
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return CloudRain
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return CloudSnow
  if (code >= 95) return CloudLightning
  return Cloud
}
function weatherColor(code: number, day: boolean): string {
  if (code <= 1) return day ? '#fbbf24' : '#c4b5fd'
  if (code === 2) return day ? '#fcd34d' : '#a5b4fc'
  if (code >= 95) return '#a78bfa'
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return '#60a5fa'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '#e0f2fe'
  return '#94a3b8'
}
function weatherLabel(code: number, de: boolean): string {
  const L: [number[], string, string][] = [
    [[0], 'Klar', 'Clear'],
    [[1], 'Überwiegend klar', 'Mostly clear'],
    [[2], 'Teilweise bewölkt', 'Partly cloudy'],
    [[3], 'Bewölkt', 'Overcast'],
    [[45, 48], 'Nebel', 'Fog'],
    [[51, 53, 55, 56, 57], 'Niesel', 'Drizzle'],
    [[61, 63, 65, 66, 67, 80, 81, 82], 'Regen', 'Rain'],
    [[71, 73, 75, 77, 85, 86], 'Schnee', 'Snow'],
    [[95, 96, 99], 'Gewitter', 'Thunderstorm'],
  ]
  const hit = L.find(([codes]) => codes.includes(code))
  return hit ? (de ? hit[1] : hit[2]) : de ? 'Wetter' : 'Weather'
}

type Wx = { temp: number; code: number; day: boolean; sunrise: string; sunset: string }
type Ev = { id: number; title: string; start: string; end: string; all_day: boolean; source_color?: string }

/** Ort aus Einstellung, sonst aus dem ersten Wetter-Plugin des Dashboards. */
function useWeatherPlace(own: string): { name: string; cc: string } {
  const fromWeather = useDashboardStore((s) => {
    const d = s.dashboards.find((x) => x.id === s.activeDashboardId)
    const p = d?.plugins.find((x) => x.pluginId === 'weather')
    return p ? `${str(p.config?.locationQuery)}|${str(p.config?.countryCode)}` : ''
  })
  if (own) return { name: own, cc: '' }
  const [name, cc] = fromWeather.split('|')
  return { name: name || '', cc: cc || '' }
}

/** Zugang aus dem ersten SelfMailer-Kalender-Plugin des Dashboards (gleicher Weg wie der Kalender selbst). */
function useCalendarAccess(): { base: string; token: string } {
  const v = useDashboardStore((s) => {
    const d = s.dashboards.find((x) => x.id === s.activeDashboardId)
    const p = d?.plugins.find((x) => x.pluginId === 'selfmailer-calendar')
    return p ? `${str(p.config?.base)}\n${str(p.config?.token)}` : ''
  })
  const [base, token] = v.split('\n')
  return { base: base || '', token: token || '' }
}

function useWeather(enabled: boolean, name: string, cc: string, de: boolean, active: boolean): Wx | null {
  const [wx, setWx] = useState<Wx | null>(null)
  useEffect(() => {
    if (!enabled || !name || !active) return
    let alive = true
    const ac = new AbortController()
    const run = async () => {
      try {
        // Gleiche Abfrage wie das Wetter-Plugin → teilt sich dessen Server-Cache.
        const q = new URLSearchParams({ name, language: de ? 'de' : 'en', includeHourly: '1', includeDaily: '1', includeAir: '1', unit: 'metric' })
        if (cc.length === 2) q.set('countryCode', cc.toUpperCase())
        const res = await fetch(`/api/plugins/weather/resolve?${q}`, { signal: ac.signal, cache: 'no-store' })
        if (!res.ok) return
        const j = (await res.json()) as { forecast?: { current?: Record<string, unknown>; daily?: Record<string, unknown[]> } }
        const c = j.forecast?.current
        const dl = j.forecast?.daily
        if (!alive || !c) return
        setWx({
          temp: nm(c.temperature_2m, NaN),
          code: nm(c.weather_code, 3),
          day: nm(c.is_day, 1) === 1,
          sunrise: String(dl?.sunrise?.[0] ?? ''),
          sunset: String(dl?.sunset?.[0] ?? ''),
        })
      } catch {
        /* Wetter ist nur Beiwerk */
      }
    }
    void run()
    const t = setInterval(() => void run(), 15 * 60_000)
    return () => {
      alive = false
      ac.abort()
      clearInterval(t)
    }
  }, [enabled, name, cc, de, active])
  return wx
}

function useTodayEvents(enabled: boolean, base: string, token: string, active: boolean, dayKey: string): Ev[] | null {
  const [evs, setEvs] = useState<Ev[] | null>(null)
  useEffect(() => {
    if (!enabled || !base || !token || !active) return
    let alive = true
    const run = async () => {
      try {
        const from = new Date()
        from.setHours(0, 0, 0, 0)
        const to = new Date(from)
        to.setHours(23, 59, 59, 0)
        const res = await fetch('/api/plugins/selfmailer-calendar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'summary', base, token, from: from.toISOString(), to: to.toISOString() }),
          cache: 'no-store',
        })
        if (!res.ok) return
        const j = (await res.json()) as { events?: Ev[] }
        if (!alive) return
        const list = Array.isArray(j.events) ? j.events : []
        list.sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start))
        setEvs(list)
      } catch {
        /* Termine sind nur Beiwerk */
      }
    }
    void run()
    const t = setInterval(() => void run(), 5 * 60_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [enabled, base, token, active, dayKey])
  return evs
}

function hm(iso: string, de: boolean): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(de ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
}
function dayLength(rise: string, set: string, de: boolean): string {
  const ms = new Date(set).getTime() - new Date(rise).getTime()
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const m = Math.round(ms / 60000)
  return de ? `${Math.floor(m / 60)} h ${m % 60} min Tag` : `${Math.floor(m / 60)} h ${m % 60} min day`
}

const muted = 'var(--text-muted)'
const chipStyle = (fs: number): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: Math.round(fs * 0.4),
  padding: `${Math.round(fs * 0.3)}px ${Math.round(fs * 0.7)}px`,
  borderRadius: 8,
  background: 'var(--surface-2)',
  border: '1px solid var(--border)',
  fontSize: fs,
  fontWeight: 600,
  color: 'var(--text)',
  whiteSpace: 'nowrap',
})

function Widget({ config }: PluginWidgetProps) {
  const { de } = usePluginLocale()
  const { active } = usePollingActive()
  const [ref, box] = useBoxSize()
  const [now, setNow] = useState<Date | null>(null)
  const tz = str(config.timezone) || undefined
  const h24 = config.format24h !== false
  const showSec = config.showSeconds !== false
  const showDate = config.showDate !== false
  const look = lookOf(config.look)
  const showSun = config.showSun !== false
  const showEvents = config.showEvents !== false
  const showWeather = config.showWeather !== false
  const loc = de ? 'de-DE' : 'en-GB'

  useEffect(() => {
    setNow(new Date())
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  const place = useWeatherPlace(str(config.sunPlace))
  const needWx = (look === 'band' && showWeather) || (look !== 'classic' && look !== 'band' && showSun)
  const wx = useWeather(needWx, place.name, place.cc, de, active)
  const cal = useCalendarAccess()
  const z = now ? zoned(now, tz) : null
  const dayKey = z ? `${z.getFullYear()}-${z.getMonth()}-${z.getDate()}` : ''
  const events = useTodayEvents(look === 'info' && showEvents, cal.base, cal.token, active, dayKey)

  const timeHM = now ? now.toLocaleTimeString(loc, { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: !h24 }) : '--:--'
  const secs = now ? String(now.toLocaleTimeString('en-GB', { timeZone: tz, second: '2-digit' })).padStart(2, '0').slice(-2) : '--'
  const timeFull = now ? now.toLocaleTimeString(loc, { timeZone: tz, hour: '2-digit', minute: '2-digit', ...(showSec ? { second: '2-digit' } : {}), hour12: !h24 }) : '--:--:--'
  const dateLong = now ? now.toLocaleDateString(loc, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''
  const weekday = now ? now.toLocaleDateString(loc, { timeZone: tz, weekday: 'long' }) : ''
  const dateShort = now ? now.toLocaleDateString(loc, { timeZone: tz, day: 'numeric', month: 'short' }) : ''
  const dateMid = now ? now.toLocaleDateString(loc, { timeZone: tz, day: 'numeric', month: 'long', year: 'numeric' }) : ''
  const kw = z ? `${de ? 'KW' : 'Wk'} ${isoWeek(z)}` : ''
  const city = str(config.cityName)
  const label = city || tz || ''

  const { w, h } = box
  const measured = w > 0 && h > 0

  /* ---------- Klassisch (unverändert) ---------- */
  if (look === 'classic') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', width: '100%', minWidth: 0, gap: '2px', padding: '2px 4px', boxSizing: 'border-box' }}>
        <p className="tabular-nums tracking-tight" style={{ color: 'var(--accent)', fontVariantNumeric: 'tabular-nums', fontSize: showSec ? 'clamp(0.85rem, min(5vw, 18cqmin), 2.5rem)' : 'clamp(0.95rem, min(5.5vw, 22cqmin), 3rem)', fontWeight: 800, lineHeight: 1.05, textAlign: 'center', wordBreak: 'break-word' }}>{timeFull}</p>
        {showDate ? <p style={{ fontSize: 'clamp(0.65rem, min(2.8vw, 9cqmin), 0.95rem)', color: muted, textAlign: 'center', lineHeight: 1.2, maxWidth: '100%' }}>{dateLong}</p> : null}
        {label ? <p style={{ fontSize: '0.75em', marginTop: '4px', padding: '2px 8px', borderRadius: '999px', background: 'var(--surface-2)', color: muted, border: '1px solid var(--border)' }}>{label}</p> : null}
      </div>
    )
  }

  const sunChips = (fs: number): ReactNode[] =>
    showSun && wx?.sunrise && wx.sunset
      ? [
          <span key="sr" style={chipStyle(fs)}><Sunrise aria-hidden style={{ width: fs * 1.1, height: fs * 1.1, color: '#fbbf24' }} />{hm(wx.sunrise, de)}</span>,
          <span key="ss" style={chipStyle(fs)}><Sunset aria-hidden style={{ width: fs * 1.1, height: fs * 1.1, color: '#fb923c' }} />{hm(wx.sunset, de)}</span>,
        ]
      : []

  const shell: CSSProperties = { height: '100%', width: '100%', minWidth: 0, minHeight: 0, boxSizing: 'border-box', overflow: 'hidden', padding: h < 70 ? '2px 6px' : '6px 10px' }

  /* ---------- Info: große Uhr, Datum, KW/Sonne, heutige Termine ---------- */
  if (look === 'info') {
    const f = Math.max(14, Math.min(w / 4.4, h * 0.36, 120))
    const fsChip = Math.max(10, Math.min(14, f * 0.17))
    const fsDate = Math.max(11, Math.min(22, f * 0.24))
    const roomChips = h > f * 1.25 + fsDate * 1.4 + fsChip * 2.4
    const roomEvents = h > f * 1.25 + fsDate * 1.4 + fsChip * 2.4 + 34
    const evRowH = Math.max(24, fsChip * 2.3)
    const evSpace = h - (f * 1.25 + fsDate * 1.4 + fsChip * 2.4 + 24)
    const evMax = Math.max(1, Math.floor(evSpace / (evRowH + 4)))
    const evs = events ?? []
    const dl = showSun && wx ? dayLength(wx.sunrise, wx.sunset, de) : ''
    return (
      <div ref={ref} style={{ ...shell, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: Math.max(4, f * 0.1) }}>
        {measured ? (
          <>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: f * 0.12 }}>
              <span className="tabular-nums" style={{ fontSize: f, fontWeight: 800, lineHeight: 1, color: 'var(--accent)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' }}>{timeHM}</span>
              {showSec ? <span className="tabular-nums" style={{ fontSize: f * 0.32, fontWeight: 700, color: muted, fontVariantNumeric: 'tabular-nums' }}>:{secs}</span> : null}
            </div>
            {showDate ? <div style={{ textAlign: 'center', fontSize: fsDate, fontWeight: 600, color: 'var(--text)', lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{dateLong}</div> : null}
            {roomChips ? (
              <div style={{ display: 'flex', justifyContent: 'center', gap: 6, flexWrap: 'wrap', maxHeight: fsChip * 2.2, overflow: 'hidden' }}>
                <span style={chipStyle(fsChip)}>{kw}</span>
                {sunChips(fsChip)}
                {dl && w > 380 ? <span style={chipStyle(fsChip)}>{dl}</span> : null}
                {label ? <span style={{ ...chipStyle(fsChip), color: muted }}>{label}</span> : null}
              </div>
            ) : null}
            {roomEvents && showEvents && cal.base && events ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                {evs.length === 0 ? (
                  <div style={{ fontSize: fsChip, color: muted, textAlign: 'center' }}>{de ? 'Heute keine Termine' : 'No events today'}</div>
                ) : (
                  evs.slice(0, evMax).map((ev, i) => (
                    <div key={ev.id ?? i} style={{ display: 'flex', alignItems: 'center', gap: 10, height: evRowH, padding: '0 10px', borderRadius: 8, background: 'var(--surface-2)', borderLeft: `3px solid ${ev.source_color || 'var(--accent)'}`, minWidth: 0 }}>
                      <span style={{ fontSize: fsChip * 0.85, fontWeight: 700, color: muted, flexShrink: 0 }}>{i === 0 ? (de ? 'HEUTE' : 'TODAY') : ''}</span>
                      <span style={{ flex: 1, minWidth: 0, fontSize: fsChip * 1.05, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title || (de ? '(ohne Titel)' : '(no title)')}</span>
                      <span style={{ fontSize: fsChip * 0.9, color: muted, flexShrink: 0 }}>{ev.all_day ? (de ? 'ganztägig' : 'all day') : hm(ev.start, de)}</span>
                    </div>
                  ))
                )}
                {evs.length > evMax ? <div style={{ fontSize: fsChip * 0.85, color: muted, textAlign: 'center' }}>+{evs.length - evMax} {de ? 'weitere' : 'more'}</div> : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    )
  }

  /* ---------- Kopfband: Uhr | Tag, Datum, KW | Wetter jetzt ---------- */
  if (look === 'band') {
    const f = Math.max(14, Math.min(h * 0.66, w / 5.2, 72))
    const fsSub = Math.max(10, Math.min(18, f * 0.27))
    const WIcon = wx ? weatherIcon(wx.code, wx.day) : null
    const showWx = showWeather && wx && WIcon && w > f * 4.2
    const showMid = showDate && w > f * 2.9
    return (
      <div ref={ref} style={{ ...shell, display: 'flex', alignItems: 'center', gap: Math.max(8, f * 0.25) }}>
        {measured ? (
          <>
            <span className="tabular-nums" style={{ fontSize: f, fontWeight: 800, lineHeight: 1, color: 'var(--accent)', fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em', flexShrink: 0 }}>{showSec && w > f * 5.6 ? timeFull : timeHM}</span>
            {showMid ? (
              <div style={{ lineHeight: 1.25, minWidth: 0 }}>
                <div style={{ fontSize: fsSub * 1.1, fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{weekday}</div>
                <div style={{ fontSize: fsSub * 0.9, color: muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{dateShort} · {kw}</div>
              </div>
            ) : null}
            <span style={{ flex: 1 }} />
            {showWx && wx && WIcon ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: f * 0.18, flexShrink: 0 }} title={weatherLabel(wx.code, de)}>
                <WIcon aria-hidden strokeWidth={1.75} style={{ width: f * 0.72, height: f * 0.72, color: weatherColor(wx.code, wx.day) }} />
                <div style={{ lineHeight: 1.15, textAlign: 'right' }}>
                  <div className="tabular-nums" style={{ fontSize: f * 0.55, fontWeight: 800, color: 'var(--accent)' }}>{Number.isFinite(wx.temp) ? `${Math.round(wx.temp)}°` : '—'}</div>
                  {h > 44 ? <div style={{ fontSize: fsSub * 0.8, color: muted, whiteSpace: 'nowrap' }}>{weatherLabel(wx.code, de)}</div> : null}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    )
  }

  /* ---------- Analog + digital ---------- */
  const side = w > h * 1.5
  const d = Math.max(30, side ? Math.min(h - 8, w * 0.42) : Math.min(w - 8, h * 0.62))
  const hh = z ? z.getHours() % 12 : 0
  const mm = z ? z.getMinutes() : 0
  const ss = z ? z.getSeconds() : 0
  const hand = (deg: number, len: number, width: number, col: string) => (
    <line x1={50} y1={50} x2={50 + len * Math.sin((deg * Math.PI) / 180)} y2={50 - len * Math.cos((deg * Math.PI) / 180)} stroke={col} strokeWidth={width} strokeLinecap="round" />
  )
  const ticks: ReactNode[] = []
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 * Math.PI) / 180
    const big = i % 5 === 0
    const r1 = big ? 40 : 43.5
    ticks.push(<line key={i} x1={50 + r1 * Math.sin(a)} y1={50 - r1 * Math.cos(a)} x2={50 + 46 * Math.sin(a)} y2={50 - 46 * Math.cos(a)} stroke={big ? 'var(--text)' : 'var(--text-muted)'} strokeWidth={big ? 1.6 : 0.6} strokeLinecap="round" opacity={big ? 1 : 0.6} />)
  }
  const fT = Math.max(14, Math.min(side ? d * 0.3 : d * 0.24, side ? (w - d) / 3.4 : w / 4))
  const fs = Math.max(10, Math.min(18, fT * 0.32))
  return (
    <div ref={ref} style={{ ...shell, display: 'flex', flexDirection: side ? 'row' : 'column', alignItems: 'center', justifyContent: 'center', gap: side ? Math.max(10, d * 0.14) : 6 }}>
      {measured ? (
        <>
          <svg width={d} height={d} viewBox="0 0 100 100" style={{ flexShrink: 0 }} aria-label={timeHM}>
            <circle cx={50} cy={50} r={48} fill="var(--surface-2)" stroke="var(--border)" />
            {ticks}
            {hand(hh * 30 + mm * 0.5, 24, 3.2, 'var(--text)')}
            {hand(mm * 6 + ss * 0.1, 35, 2.2, 'var(--text)')}
            {showSec ? hand(ss * 6, 38, 1, 'var(--accent)') : null}
            <circle cx={50} cy={50} r={2.6} fill="var(--accent)" />
          </svg>
          {(side ? w - d > 70 : h - d > 24) ? (
            <div style={{ lineHeight: 1.3, textAlign: side ? 'left' : 'center', minWidth: 0 }}>
              <div className="tabular-nums" style={{ fontSize: fT, fontWeight: 800, lineHeight: 1, color: 'var(--accent)', fontVariantNumeric: 'tabular-nums' }}>{timeHM}</div>
              {showDate && (side || h - d > fT + 30) ? (
                <>
                  <div style={{ fontSize: fs * 1.15, fontWeight: 600, color: 'var(--text)', marginTop: 4 }}>{weekday}</div>
                  <div style={{ fontSize: fs, color: muted, whiteSpace: 'nowrap' }}>{dateMid}</div>
                </>
              ) : null}
              {side && h > fT + fs * 5 ? (
                <div style={{ fontSize: fs * 0.92, color: muted, marginTop: 4, whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 5, justifyContent: side ? 'flex-start' : 'center' }}>
                  {kw}
                  {showSun && wx?.sunrise ? (
                    <>
                      <span>·</span>
                      <Sun aria-hidden style={{ width: fs, height: fs, color: '#fbbf24' }} />
                      {hm(wx.sunrise, de)}–{hm(wx.sunset, de)}
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

const TIMEZONES = ['', 'Europe/Berlin', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'America/Chicago', 'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Dubai', 'Australia/Sydney', 'UTC']

const inp: CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 6, padding: '6px 10px', fontSize: 13, outline: 'none', width: '100%' }
const lbl: CSSProperties = { fontSize: 11, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }
const hint: CSSProperties = { fontSize: 11, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.4 }

function Settings({ config, onChange }: PluginSettingsProps) {
  const { de } = usePluginLocale()
  const look = lookOf(config.look)
  const toggle = useCallback(
    (key: string, label: string, def: boolean) => {
      const on = (config[key] as boolean | undefined) ?? def
      return (
        <label key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}>
          <span style={{ fontSize: 13, color: 'var(--text)' }}>{label}</span>
          <div onClick={() => onChange(key, !on)} style={{ width: 36, height: 20, borderRadius: 10, background: on ? 'var(--accent)' : 'var(--border)', position: 'relative', cursor: 'pointer', transition: 'background 0.2s', flexShrink: 0 }}>
            <div style={{ position: 'absolute', top: 2, left: on ? 18 : 2, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.2s' }} />
          </div>
        </label>
      )
    },
    [config, onChange],
  )
  const names: Record<Look, [string, string, string, string]> = {
    classic: ['Klassisch', 'Classic', 'Uhrzeit und Datum, wie bisher.', 'Time and date, as before.'],
    info: ['Info', 'Info', 'Große Uhr, Datum, KW, Sonnenzeiten und heutige Termine.', 'Large clock, date, week, sun times and today’s events.'],
    band: ['Kopfband', 'Header band', 'Flache Leiste: Uhr, Tag/Datum/KW und Wetter jetzt.', 'Flat bar: clock, day/date/week and current weather.'],
    analog: ['Analog', 'Analog', 'Zifferblatt plus Digitalzeit und Datum.', 'Clock face plus digital time and date.'],
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <label style={lbl}>{de ? 'Ansicht' : 'Style'}</label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
          {LOOKS.map((l) => (
            <button key={l} type="button" onClick={() => onChange('look', l)} style={{ padding: '6px 4px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', border: `1px solid ${look === l ? 'var(--accent)' : 'var(--border)'}`, background: look === l ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'var(--surface)', color: look === l ? 'var(--accent)' : 'var(--text)' }}>
              {de ? names[l][0] : names[l][1]}
            </button>
          ))}
        </div>
        <p style={hint}>{de ? names[look][2] : names[look][3]}</p>
      </div>
      <div>
        <label style={lbl}>{de ? 'Zeitzone' : 'Timezone'}</label>
        <select style={{ ...inp, cursor: 'pointer' }} value={str(config.timezone)} onChange={(e) => onChange('timezone', e.target.value)}>
          {TIMEZONES.map((t) => (
            <option key={t} value={t}>{t === '' ? (de ? 'Lokal (auto)' : 'Local (auto)') : t}</option>
          ))}
        </select>
        <p style={hint}>{de ? 'Nicht in der Liste? Unten manuell eintragen:' : 'Not in the list? Enter manually below:'}</p>
        <input style={{ ...inp, marginTop: 4 }} value={str(config.timezone)} onChange={(e) => onChange('timezone', e.target.value)} placeholder={de ? 'z. B. America/Toronto' : 'e.g. America/Toronto'} />
      </div>
      <div>
        <label style={lbl}>{de ? 'Stadtname' : 'City name'}</label>
        <input style={inp} value={str(config.cityName)} onChange={(e) => onChange('cityName', e.target.value)} placeholder={de ? 'z. B. Berlin, New York, Tokyo' : 'e.g. Berlin, New York, Tokyo'} />
        <p style={hint}>{de ? 'Wird unter bzw. neben der Uhrzeit angezeigt' : 'Shown under or beside the time'}</p>
      </div>
      {toggle('format24h', de ? '24-Stunden-Format' : '24-hour format', true)}
      {toggle('showSeconds', de ? 'Sekunden anzeigen' : 'Show seconds', true)}
      {toggle('showDate', de ? 'Datum anzeigen' : 'Show date', true)}
      {look !== 'classic' ? (
        <>
          {look !== 'band' ? toggle('showSun', de ? 'Sonnenauf- & -untergang' : 'Sunrise & sunset', true) : null}
          {look === 'band' ? toggle('showWeather', de ? 'Wetter jetzt' : 'Current weather', true) : null}
          {look === 'info' ? toggle('showEvents', de ? 'Heutige Termine (SelfMailer-Kalender)' : 'Today’s events (SelfMailer calendar)', true) : null}
          <div>
            <label style={lbl}>{de ? 'Ort für Wetter & Sonnenzeiten' : 'Place for weather & sun times'}</label>
            <input style={inp} value={str(config.sunPlace)} onChange={(e) => onChange('sunPlace', e.target.value)} placeholder={de ? 'leer = Ort aus dem Wetter-Plugin' : 'empty = place from the weather plugin'} />
            <p style={hint}>{de ? 'Termine kommen aus dem SelfMailer-Kalender-Plugin auf diesem Dashboard.' : 'Events come from the SelfMailer calendar plugin on this dashboard.'}</p>
          </div>
        </>
      ) : null}
    </div>
  )
}

export const meta: PluginMeta = {
  id: 'clock',
  name: 'Clock & Date',
  description: 'Displays the current time and date with timezone support. Styles: classic, info, header band, analog.',
  version: '1.3.0',
  author: 'SelfDashboard',
  category: 'utility',
  icon: '🕐',
  configSchema: [
    { key: 'look', label: 'Ansicht', type: 'text', defaultValue: 'classic' },
    { key: 'timezone', label: 'Timezone', type: 'text', placeholder: 'Europe/Berlin', defaultValue: '' },
    { key: 'format24h', label: '24h Format', type: 'boolean', defaultValue: true },
    { key: 'showSeconds', label: 'Show Seconds', type: 'boolean', defaultValue: true },
    { key: 'showDate', label: 'Show Date', type: 'boolean', defaultValue: true },
    { key: 'cityName', label: 'City Name', type: 'text', placeholder: 'z.B. Berlin, New York, Tokyo', defaultValue: '' },
    { key: 'showSun', label: 'Sonnenzeiten', type: 'boolean', defaultValue: true },
    { key: 'showWeather', label: 'Wetter jetzt', type: 'boolean', defaultValue: true },
    { key: 'showEvents', label: 'Heutige Termine', type: 'boolean', defaultValue: true },
    { key: 'sunPlace', label: 'Ort für Wetter/Sonne', type: 'text', defaultValue: '' },
  ],
}

export const component: PluginComponent = { Widget, Settings }
