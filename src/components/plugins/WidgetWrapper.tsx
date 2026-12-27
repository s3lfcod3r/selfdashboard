'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { X, GripVertical, Settings, Loader2, Copy, Check, SlidersHorizontal, RotateCcw } from 'lucide-react'
import { pluginRegistry } from '@/lib/pluginRegistry'
import {
  getPluginVolumeLoadPhase,
  getPluginVolumeLoadServerSnapshot,
  getPluginVolumeLoadVersion,
  subscribePluginVolumeLoad,
} from '@/lib/pluginVolumeLoad'
import { useDashboardStore } from '@/lib/store'
import { t } from '@/lib/i18n'
import { displayPluginMeta } from '@/lib/pluginMetaI18n'
import { useCanUsePlugin } from '@/components/layout/AuthUserMenu'
import { ConfirmTwiceDialog } from '@/components/ui/ConfirmTwiceDialog'
import { PluginConfigModal } from '@/components/ui/PluginConfigModal'
import { Portal } from '@/components/ui/Portal'
import type { PluginInstance } from '@/types'
import { FINE_COLS, MIN_FINE, fromFine, toFine } from '@/lib/gridUnits'

export type WidgetLayoutMode = 'phone' | 'tablet' | 'desktop'

interface Props {
  instance: PluginInstance
  editMode?: boolean
  layoutMode?: WidgetLayoutMode
}

/** Inhaltsgröße pro Kachel (Zoom des Plugin-Inhalts). */
const ZOOM_MIN = 0.3
const ZOOM_MAX = 2
const ZOOM_STEP = 0.05

function coercePluginZoom(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(n * 20) / 20))
}

export type PanelBackground = 'normal' | 'clear' | 'none'

function coerceBackground(v: unknown): PanelBackground {
  return v === 'clear' || v === 'none' ? v : 'normal'
}

function coercePadding(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return 8
  return Math.max(0, Math.min(48, Math.round(n)))
}

function lazyWidgetsDisabled(): boolean {
  try {
    return window.localStorage.getItem('sd:noLazyWidgets') === '1'
  } catch {
    return false
  }
}

/**
 * Hängt das Widget erst ein, wenn seine Kachel bis auf 400 px an den sichtbaren
 * Bereich herankommt — Kacheln weiter unten (große Dashboards) kosten beim Laden
 * weder Render-Zeit noch Datenabrufe. Einmal sichtbar, bleibt das Widget eingehängt.
 * Im Bearbeitungsmodus sofort (Kacheln werden verschoben). Abschalten:
 * localStorage.setItem('sd:noLazyWidgets', '1').
 */
function LazyMount({ eager, children }: { eager: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(
    () =>
      eager ||
      (typeof window !== 'undefined' && (typeof IntersectionObserver === 'undefined' || lazyWidgetsDisabled())),
  )
  useEffect(() => {
    if (eager) setVisible(true)
  }, [eager])
  useEffect(() => {
    if (visible) return
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          io.disconnect()
        }
      },
      { rootMargin: '400px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [visible])
  return (
    <div
      ref={ref}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {visible ? children : null}
    </div>
  )
}

const iconBtn = (active: boolean): React.CSSProperties => ({
  background: active ? 'var(--accent)' : 'var(--surface)',
  border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
  borderRadius: '5px', padding: '4px 5px', cursor: 'pointer',
  color: active ? '#fff' : 'var(--text-muted)', display: 'flex', alignItems: 'center',
})

const segBtn = (active: boolean): React.CSSProperties => ({
  flex: 1, padding: '5px 4px', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 600,
  background: active ? 'var(--accent)' : 'var(--surface-2, var(--surface))',
  border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
  color: active ? '#fff' : 'var(--text)',
})

const menuBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: '5px', padding: '5px 8px', borderRadius: '6px',
  background: 'var(--surface-2, var(--surface))', border: '1px solid var(--border)',
  color: 'var(--text)', cursor: 'pointer', fontSize: '11px', fontWeight: 600,
}

const menuTitle: React.CSSProperties = {
  fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em',
  color: 'var(--text-muted)', margin: 0,
}

function Stepper({ label, value, canDec, canInc, onDec, onInc }: {
  label: string
  value: string
  canDec: boolean
  canInc: boolean
  onDec: () => void
  onInc: () => void
}) {
  const btn = (active: boolean): React.CSSProperties => ({
    width: '26px', height: '24px', borderRadius: '6px', cursor: active ? 'pointer' : 'default',
    background: 'var(--surface-2, var(--surface))', border: '1px solid var(--border)',
    color: active ? 'var(--text)' : 'var(--border)', fontSize: '14px', fontWeight: 700, lineHeight: 1,
  })
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
      <span style={{ flex: 1, color: 'var(--text-muted)' }}>{label}</span>
      <button style={btn(canDec)} disabled={!canDec} onClick={onDec} aria-label={`${label} −`}>−</button>
      <span style={{ minWidth: '58px', textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
      <button style={btn(canInc)} disabled={!canInc} onClick={onInc} aria-label={`${label} +`}>+</button>
    </div>
  )
}

export function WidgetWrapper({ instance, editMode, layoutMode = 'desktop' }: Props) {
  const [hovering, setHovering] = useState(false)
  const [configOpen, setConfigOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false)
  const [copiedTo, setCopiedTo] = useState<string | null>(null)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelPos, setPanelPos] = useState<{ top: number; left: number } | null>(null)
  useEffect(() => {
    if (!editMode) {
      setPanelOpen(false)
      setCopyOpen(false)
      setConfirmRemove(false)
    }
  }, [editMode])
  useEffect(() => {
    if (!panelOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanelOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panelOpen])
  // Granulare Selektoren statt useDashboardStore() ohne Selektor: sonst
  // re-rendert JEDES Widget bei jeder Store-Änderung (DashboardGrid-Muster).
  // Aktionen sind in Zustand stabile Referenzen → einzelne Selektoren genügen.
  const activeDashboard = useDashboardStore((s) => s.activeDashboard)
  const dashboards = useDashboardStore((s) => s.dashboards)
  const copyPluginToDashboard = useDashboardStore((s) => s.copyPluginToDashboard)
  const removePlugin = useDashboardStore((s) => s.removePlugin)
  const updatePluginConfig = useDashboardStore((s) => s.updatePluginConfig)
  const updatePluginLayout = useDashboardStore((s) => s.updatePluginLayout)
  const updatePluginLayoutPhone = useDashboardStore((s) => s.updatePluginLayoutPhone)
  const updatePluginLayoutTablet = useDashboardStore((s) => s.updatePluginLayoutTablet)
  const locale = useDashboardStore((s) => s.locale)
  const volumePhase = useSyncExternalStore(
    subscribePluginVolumeLoad,
    getPluginVolumeLoadPhase,
    getPluginVolumeLoadServerSnapshot,
  )
  useSyncExternalStore(subscribePluginVolumeLoad, getPluginVolumeLoadVersion, () => 0)
  const dash = activeDashboard()
  const pluginAllowed = useCanUsePlugin(instance.pluginId)
  const registered = pluginRegistry.get(instance.pluginId)
  const volumeStillLoading = (volumePhase === 'pending' || volumePhase === 'loading') && !registered

  const pluginZoom = coercePluginZoom(instance.config.__zoom)
  const pluginPadding = coercePadding(instance.config.__padding)
  const panelBg = coerceBackground(instance.config.__bg)

  const setPluginZoom = (zoom: number) =>
    updatePluginConfig(instance.instanceId, { __zoom: coercePluginZoom(zoom) })
  const setPluginPadding = (p: number) =>
    updatePluginConfig(instance.instanceId, { __padding: coercePadding(p) })
  const setPanelBg = (bg: PanelBackground) =>
    updatePluginConfig(instance.instanceId, { __bg: bg })
  const resetAppearance = () =>
    updatePluginConfig(instance.instanceId, { __zoom: 1, __padding: 8, __bg: 'normal' })

  // Größe in Feinschritten (lib/gridUnits) — keine Mindestgröße aus Plugin-Meta mehr.
  const base = instance.layout
  const sizeH = toFine(
    layoutMode === 'phone'
      ? (instance.layoutPhone?.h ?? base.h)
      : layoutMode === 'tablet'
        ? (instance.layoutTablet?.h ?? base.h)
        : base.h,
    4,
  )
  const sizeW =
    layoutMode === 'phone'
      ? FINE_COLS
      : toFine(layoutMode === 'tablet' ? (instance.layoutTablet?.w ?? base.w) : base.w, 4)

  const changeHeight = (delta: number) => {
    const h = fromFine(Math.max(MIN_FINE, sizeH + delta))
    if (layoutMode === 'phone') updatePluginLayoutPhone(instance.instanceId, { h })
    else if (layoutMode === 'tablet') updatePluginLayoutTablet(instance.instanceId, { h })
    else updatePluginLayout(instance.instanceId, { ...instance.layout, h })
  }

  const changeWidth = (delta: number) => {
    if (layoutMode === 'phone') return
    const w = fromFine(Math.max(MIN_FINE, Math.min(FINE_COLS, sizeW + delta)))
    if (layoutMode === 'tablet') updatePluginLayoutTablet(instance.instanceId, { w })
    else updatePluginLayout(instance.instanceId, { ...instance.layout, w })
  }

  const openPanelMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (panelOpen) {
      setPanelOpen(false)
      return
    }
    // Menü NEBEN die Kachel setzen (rechts, sonst links, sonst darunter/darüber),
    // damit man beim Einstellen sieht, wie sich die Kachel verändert.
    const btn = e.currentTarget.getBoundingClientRect()
    const tile = e.currentTarget.closest('.widget-panel')?.getBoundingClientRect() ?? btn
    const width = 268
    const height = 340
    const gap = 10
    const vw = window.innerWidth
    const vh = window.innerHeight
    const clampTop = (t: number) => Math.min(Math.max(8, t), Math.max(8, vh - height - 8))
    const clampLeft = (l: number) => Math.min(Math.max(8, l), Math.max(8, vw - width - 8))
    let pos: { top: number; left: number }
    if (vw - tile.right >= width + gap + 8) pos = { left: tile.right + gap, top: clampTop(tile.top) }
    else if (tile.left >= width + gap + 8) pos = { left: tile.left - width - gap, top: clampTop(tile.top) }
    else if (vh - tile.bottom >= height + gap + 8) pos = { left: clampLeft(tile.left), top: tile.bottom + gap }
    else if (tile.top >= height + gap + 8) pos = { left: clampLeft(tile.left), top: tile.top - height - gap }
    else pos = { left: clampLeft(btn.right - width), top: clampTop(btn.bottom + 6) }
    setPanelPos(pos)
    setCopyOpen(false)
    setPanelOpen(true)
  }

  const otherDashboards = dashboards.filter((d) => d.id !== dash.id)
  const handleCopyTo = (targetId: string, targetName: string) => {
    const newId = copyPluginToDashboard(instance.instanceId, targetId)
    setCopyOpen(false)
    if (newId) {
      setCopiedTo(targetName)
      setTimeout(() => setCopiedTo(null), 2000)
    }
  }

  const tileName = registered ? displayPluginMeta(registered.meta, locale).name : instance.pluginId
  const removeDialog = confirmRemove ? (
    <ConfirmTwiceDialog
      question={t(locale, 'confirmDeleteTile').replace('{name}', () => tileName)}
      hint={t(locale, 'confirmDeleteTileHint')}
      onConfirm={() => removePlugin(instance.instanceId)}
      onCancel={() => setConfirmRemove(false)}
    />
  ) : null

  if (!pluginAllowed) {
    return (
      <div className="widget-panel h-full" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 12 }}>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
          {locale === 'de'
            ? `Plugin „${instance.pluginId}“ ist für dein Konto nicht freigegeben.`
            : `Plugin “${instance.pluginId}” is not allowed for your account.`}
        </p>
        {editMode ? (
          <button className="btn-ghost" style={{ marginTop: '8px', fontSize: '12px' }} onClick={() => setConfirmRemove(true)}>
            {t(locale, 'removeWidget')}
          </button>
        ) : null}
        {removeDialog}
      </div>
    )
  }

  if (!registered) {
    if (volumeStillLoading) {
      return (
        <div className="widget-panel h-full" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: '8px' }}>
          <Loader2 size={20} className="sd-widget-load-spin" style={{ color: 'var(--accent)' }} aria-hidden />
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>{t(locale, 'pluginLoading')}</p>
        </div>
      )
    }
    return (
      <div className="widget-panel h-full" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
          {t(locale, 'pluginNotFound')} <strong>{instance.pluginId}</strong>
        </p>
        <button className="btn-ghost" style={{ marginTop: '8px', fontSize: '12px' }} onClick={() => setConfirmRemove(true)}>
          {t(locale, 'removeWidget')}
        </button>
        {removeDialog}
      </div>
    )
  }

  const { Widget } = registered.component
  const hasSettings = !!registered.component.Settings

  return (
    <>
      <div
        className={`widget-panel h-full${panelBg !== 'normal' ? ` sd-panel-bg-${panelBg}` : ''}`}
        style={{ position: 'relative', padding: `${pluginPadding}px` }}
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
      >
        {/* Edit border */}
        {editMode && (
          <div style={{
            position: 'absolute', inset: 0, borderRadius: '14px',
            pointerEvents: 'none', zIndex: 5,
            border: '2px dashed var(--accent)',
            opacity: hovering ? 0.7 : 0.3, transition: 'opacity 0.2s',
          }} />
        )}

        {/* Drag handle */}
        {editMode && (
          <div className="drag-handle" style={{
            position: 'absolute', top: '5px', left: '5px', zIndex: 100,
            background: 'var(--accent)', borderRadius: '5px',
            padding: '2px 4px', cursor: 'grab',
            opacity: hovering ? 0.9 : 0.4, transition: 'opacity 0.2s',
            display: 'flex', alignItems: 'center',
          }}>
            <GripVertical size={11} color="#fff" />
          </div>
        )}

        {/* Controls — top right, only in edit mode on hover */}
        {/* Bearbeiten: nur zwei kleine Knöpfe, damit sie auch auf winzige Kacheln passen.
            Alles Weitere steckt im Menü „Größe & Darstellung“. */}
        {editMode && (hovering || panelOpen || layoutMode !== 'desktop') && (
          <div
            style={{
              position: 'absolute',
              top: '5px',
              right: '5px',
              zIndex: 100,
              display: 'flex',
              gap: '3px',
              alignItems: 'center',
              pointerEvents: 'auto',
            }}
          >
            <button
              onClick={openPanelMenu}
              title={t(locale, 'tileAppearance')}
              aria-label={t(locale, 'tileAppearance')}
              aria-expanded={panelOpen}
              style={iconBtn(panelOpen)}
            >
              <SlidersHorizontal size={11} />
            </button>
            <button
              onClick={() => setConfirmRemove(true)}
              title={t(locale, 'removeWidget')}
              aria-label={t(locale, 'removeWidget')}
              style={iconBtn(false)}
            >
              <X size={11} />
            </button>
          </div>
        )}

        {removeDialog}

        {/* Menü „Größe & Darstellung“ (Portal: entkommt overflow:hidden der Kachel) */}
        {editMode && panelOpen && panelPos && (
          <Portal>
            <div onClick={() => setPanelOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 4999 }} />
            <div
              role="dialog"
              aria-label={t(locale, 'tileAppearance')}
              style={{
                position: 'fixed', top: panelPos.top, left: panelPos.left, zIndex: 5000, width: '268px',
                background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '10px',
                padding: '10px 12px', boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
                display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px', color: 'var(--text)',
              }}
            >
              <p style={menuTitle}>{t(locale, 'tileSize')}</p>
              {layoutMode !== 'phone' && (
                <Stepper
                  label={t(locale, 'tileWidth')}
                  value={`${sizeW} / ${FINE_COLS}`}
                  canDec={sizeW > MIN_FINE}
                  canInc={sizeW < FINE_COLS}
                  onDec={() => changeWidth(-1)}
                  onInc={() => changeWidth(1)}
                />
              )}
              <Stepper
                label={t(locale, 'tileHeight')}
                value={String(sizeH)}
                canDec={sizeH > MIN_FINE}
                canInc
                onDec={() => changeHeight(-1)}
                onInc={() => changeHeight(1)}
              />
              <p style={{ ...menuTitle, marginTop: '4px' }}>{t(locale, 'tileAppearanceShort')}</p>
              <Stepper
                label={t(locale, 'tileContentSize')}
                value={`${Math.round(pluginZoom * 100)} %`}
                canDec={pluginZoom > ZOOM_MIN}
                canInc={pluginZoom < ZOOM_MAX}
                onDec={() => setPluginZoom(pluginZoom - ZOOM_STEP)}
                onInc={() => setPluginZoom(pluginZoom + ZOOM_STEP)}
              />
              <Stepper
                label={t(locale, 'tilePadding')}
                value={`${pluginPadding} px`}
                canDec={pluginPadding > 0}
                canInc={pluginPadding < 48}
                onDec={() => setPluginPadding(pluginPadding - 2)}
                onInc={() => setPluginPadding(pluginPadding + 2)}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span style={{ color: 'var(--text-muted)' }}>{t(locale, 'tileBackground')}</span>
                <div style={{ display: 'flex', gap: '4px' }}>
                  {([
                    ['normal', t(locale, 'tileBgNormal')],
                    ['clear', t(locale, 'tileBgClear')],
                    ['none', t(locale, 'tileBgNone')],
                  ] as const).map(([v, label]) => (
                    <button key={v} onClick={() => setPanelBg(v)} style={segBtn(panelBg === v)} aria-pressed={panelBg === v}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', borderTop: '1px solid var(--border)', paddingTop: '8px', marginTop: '2px' }}>
                <button onClick={resetAppearance} style={menuBtn} title={t(locale, 'tileReset')}>
                  <RotateCcw size={11} /> {t(locale, 'tileReset')}
                </button>
                {hasSettings && (
                  <button onClick={() => { setPanelOpen(false); setConfigOpen(true) }} style={menuBtn}>
                    <Settings size={11} /> {t(locale, 'settings')}
                  </button>
                )}
                {otherDashboards.length > 0 && (
                  <button
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect()
                      setMenuPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) })
                      setPanelOpen(false)
                      setCopyOpen(true)
                    }}
                    style={menuBtn}
                  >
                    <Copy size={11} /> {t(locale, 'tileCopy')}
                  </button>
                )}
              </div>
            </div>
          </Portal>
        )}

        {/* Copy-to-dashboard dropdown (Portal: escapes the panel's overflow:hidden) */}
        {editMode && copyOpen && menuPos && otherDashboards.length > 0 && (
          <Portal>
            <div
              onClick={() => setCopyOpen(false)}
              style={{ position: 'fixed', inset: 0, zIndex: 4999 }}
            />
            <div
              style={{
                position: 'fixed', top: menuPos.top, right: menuPos.right, zIndex: 5000,
                minWidth: '180px', maxWidth: '240px', maxHeight: '260px', overflowY: 'auto',
                background: 'var(--surface)', border: '1px solid var(--border)',
                borderRadius: '8px', padding: '6px', boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
              }}
            >
              <p style={{ fontSize: '10px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', margin: '4px 6px 6px' }}>
                {locale === 'de' ? 'Kopieren nach…' : 'Copy to…'}
              </p>
              {otherDashboards.map((d) => (
                <button
                  key={d.id}
                  onClick={() => handleCopyTo(d.id, d.name)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: '8px',
                    padding: '7px 8px', borderRadius: '6px', cursor: 'pointer',
                    background: 'none', border: 'none', textAlign: 'left',
                    color: 'var(--text)', fontSize: '13px',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-2)' }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'none' }}
                >
                  <span style={{ fontSize: '15px', lineHeight: 1, flexShrink: 0 }}>{d.icon}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
                </button>
              ))}
            </div>
          </Portal>
        )}

        {/* Copy success toast (Portal) */}
        {copiedTo && menuPos && (
          <Portal>
            <div style={{
              position: 'fixed', top: menuPos.top, right: menuPos.right, zIndex: 5000,
              display: 'flex', alignItems: 'center', gap: '6px',
              background: 'var(--accent)', color: '#fff',
              borderRadius: '8px', padding: '6px 10px', fontSize: '12px', fontWeight: 600,
              boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
            }}>
              <Check size={13} />
              {locale === 'de' ? `Kopiert → ${copiedTo}` : `Copied → ${copiedTo}`}
            </div>
          </Portal>
        )}

        {/* Plugin slot: clip to panel; scale pre-layout size so visual bounds match panel (same idea as DashboardGrid). */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            minWidth: 0,
            position: 'relative',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            containerType: 'size',
            zIndex: 1,
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              transformOrigin: 'top left',
              transform: pluginZoom !== 1 ? `scale(${pluginZoom})` : undefined,
              width: pluginZoom !== 1 ? `${100 / pluginZoom}%` : '100%',
              height: pluginZoom !== 1 ? `${100 / pluginZoom}%` : '100%',
              minWidth: 0,
              minHeight: 0,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <LazyMount eager={!!editMode}>
              <Widget
                instanceId={instance.instanceId}
                config={instance.config}
                theme={dash.theme}
                editMode={editMode}
                layoutMode={layoutMode}
              />
            </LazyMount>
          </div>
        </div>
      </div>

      <PluginConfigModal instance={instance} open={configOpen} onClose={() => setConfigOpen(false)} />
    </>
  )
}
