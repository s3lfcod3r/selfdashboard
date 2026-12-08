'use client'

import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import GridLayout, { Layout } from 'react-grid-layout'
import { useDashboardStore } from '@/lib/store'
import { getPluginRegistryVersion, pluginRegistry, subscribePluginRegistry } from '@/lib/pluginRegistry'
import { WidgetWrapper } from '@/components/plugins/WidgetWrapper'
import { LayoutGrid } from 'lucide-react'
import { t } from '@/lib/i18n'
import type { PluginInstance } from '@/types'
import { FINE_COLS, MIN_FINE, fineRowHeight, fromFine, toFine } from '@/lib/gridUnits'
import 'react-grid-layout/css/styles.css'
import 'react-resizable/css/styles.css'

/** Schmal (unter 768px Rasterbreite): Handy, gestapelt. */
const PHONE_BREAKPOINT_PX = 768
/** Ab dieser Rasterbreite: Desktop (12 Spalten). Zwischen PHONE und diesem Wert: Tablet. */
const DESKTOP_BREAKPOINT_PX = 1024

function coerceZoom(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.min(1.5, Math.max(0.6, Math.round(n * 10) / 10))
}

function stackedRowBoost(pluginId: string): number {
  const raw = pluginRegistry.get(pluginId)?.meta.stackedExtraH
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(24, Math.round(n))
}

/*
 * Keine Mindestgröße mehr aus Plugin-Meta oder alten Layouts: jede Kachel lässt
 * sich frei bis auf einen Feinschritt verkleinern. defaultLayout aus der Meta
 * ist nur noch die Startgröße beim Hinzufügen (PluginStoreModal).
 * Alle Werte im Raster sind Feinschritte (siehe lib/gridUnits).
 */

/** Handy: eine Spalte — h aus layoutPhone falls gesetzt, sonst Desktop-layout. */
function buildStackedLayout(plugins: PluginInstance[]): Layout[] {
  const sorted = [...plugins].sort((a, b) => {
    const ay = a.layout?.y ?? 0
    const by = b.layout?.y ?? 0
    if (ay !== by) return ay - by
    return (a.layout?.x ?? 0) - (b.layout?.x ?? 0)
  })
  let y = 0
  return sorted.map((p) => {
    const boost = toFine(stackedRowBoost(p.pluginId), 0)
    const base = p.layout
    const ph = p.layoutPhone ?? {}
    const baseH = Math.max(MIN_FINE, toFine(ph.h !== undefined ? ph.h : base?.h, 4))
    const h = baseH + boost
    const item: Layout = {
      i: p.instanceId,
      x: 0,
      y,
      w: 1,
      h,
      minW: 1,
      minH: MIN_FINE,
    }
    y += h
    return item
  })
}

/** Tablet: 12 Spalten, Merge aus layout + layoutTablet. */
function buildTabletLayout(plugins: PluginInstance[]): Layout[] {
  return plugins.map((p) => {
    const base = p.layout
    const o = p.layoutTablet ?? {}
    const rawY = o.y !== undefined ? o.y : base.y
    const y = typeof rawY === 'number' && Number.isFinite(rawY) ? rawY : 0
    return {
      i: p.instanceId,
      x: toFine(o.x !== undefined ? o.x : base.x, 0),
      y: toFine(y, 0),
      w: Math.max(MIN_FINE, toFine(o.w !== undefined ? o.w : base.w, 4)),
      h: Math.max(MIN_FINE, toFine(o.h !== undefined ? o.h : base.h, 4)),
      minW: MIN_FINE,
      minH: MIN_FINE,
    }
  })
}

export function DashboardGrid() {
  /** Rebuild layouts when volume/builtin plugins register (stackedExtraH, minH from meta). */
  const registryVersion = useSyncExternalStore(
    subscribePluginRegistry,
    getPluginRegistryVersion,
    () => 0,
  )

  const activeDashboard = useDashboardStore((s) => s.activeDashboard)
  const editMode = useDashboardStore((s) => s.editMode)
  const locale = useDashboardStore((s) => s.locale)
  const updatePluginLayout = useDashboardStore((s) => s.updatePluginLayout)
  const updatePluginLayoutPhone = useDashboardStore((s) => s.updatePluginLayoutPhone)
  const updatePluginLayoutTablet = useDashboardStore((s) => s.updatePluginLayoutTablet)
  const dashboardZoom = useDashboardStore((s) => s.dashboardZoom)
  const gridGap = useDashboardStore((s) => s.gridGap)
  const gridPadding = useDashboardStore((s) => s.gridPadding)
  const userZoom = coerceZoom(dashboardZoom)
  const dash = activeDashboard()
  const plugins = dash.plugins
  const measureRef = useRef<HTMLDivElement>(null)
  const scaleInnerRef = useRef<HTMLDivElement>(null)
  /** Skip RGL's first onLayoutChange after layout/plugin meta updates (would overwrite layoutPhone with wrong h). */
  const layoutPersistReadyRef = useRef(false)
  /** Same value on server and first client paint — real width applied in useLayoutEffect (avoids React #418). */
  const [containerWidth, setContainerWidth] = useState(1200)
  /** Flow height after CSS transform:scale — without this, the browser keeps the unscaled layout height and leaves an empty band below the grid when zoom is below 1. */
  const [scaledWrapHeight, setScaledWrapHeight] = useState<number | null>(null)

  // Measure the grid track width so columns use the full main area (avoids a dead band on the right).
  // Nur im ResizeObserver-Callback messen: der läuft nach dem Layout (kein erzwungener Reflow)
  // und feuert direkt nach observe() noch vor dem ersten Paint — kein Flackern.
  useLayoutEffect(() => {
    const el = measureRef.current
    if (!el || typeof ResizeObserver === 'undefined') return

    const apply = () => {
      // Inside a transformed ancestor, getBoundingClientRect() is in viewport (scaled) pixels.
      // GridLayout needs the CSS layout width — prefer offsetWidth, else undo zoom on rect width.
      const rectW = el.getBoundingClientRect().width
      const layoutW = el.offsetWidth > 0 ? el.offsetWidth : Math.ceil(rectW / userZoom)
      const next = Math.max(200, Math.floor(layoutW))
      setContainerWidth((prev) => (prev === next ? prev : next))
    }

    const ro = new ResizeObserver(() => apply())
    ro.observe(el)
    return () => ro.disconnect()
  }, [gridPadding, userZoom])

  const isPhone = containerWidth < PHONE_BREAKPOINT_PX
  const isTablet = !isPhone && containerWidth < DESKTOP_BREAKPOINT_PX
  const layoutMode = isPhone ? 'phone' : isTablet ? 'tablet' : 'desktop'
  const gridCols = isPhone ? 1 : FINE_COLS
  const gap = Math.max(0, Number(gridGap) || 0)

  useLayoutEffect(() => {
    layoutPersistReadyRef.current = false
    const id = requestAnimationFrame(() => {
      layoutPersistReadyRef.current = true
    })
    return () => cancelAnimationFrame(id)
  }, [layoutMode, registryVersion, plugins.length])

  const desktopLayout: Layout[] = useMemo(
    () =>
      plugins.map((p) => {
        const rawY = p.layout?.y
        const y = typeof rawY === 'number' && Number.isFinite(rawY) ? rawY : 0
        return {
          i: p.instanceId,
          x: toFine(p.layout?.x, 0),
          y: toFine(y, 0),
          w: Math.max(MIN_FINE, toFine(p.layout?.w, 4)),
          h: Math.max(MIN_FINE, toFine(p.layout?.h, 4)),
          minW: MIN_FINE,
          minH: MIN_FINE,
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion intentionally recomputes layout when the plugin registry changes (min sizes load async)
    [plugins, registryVersion]
  )

  // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion intentionally recomputes layout on registry change
  const stackedLayout = useMemo(() => buildStackedLayout(plugins), [plugins, registryVersion])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion intentionally recomputes layout on registry change
  const tabletLayout = useMemo(() => buildTabletLayout(plugins), [plugins, registryVersion])

  const gridLayout = isPhone ? stackedLayout : isTablet ? tabletLayout : desktopLayout

  const zoom = userZoom

  // Collapse vertical layout space to the *visual* height when zoom ≠ 1 (transform does not shrink document flow).
  useLayoutEffect(() => {
    if (zoom === 1) {
      setScaledWrapHeight(null)
      return
    }
    const el = scaleInnerRef.current
    if (!el) return
    const measure = () => {
      const h = el.getBoundingClientRect().height
      setScaledWrapHeight((prev) => {
        const next = Math.max(0, Math.ceil(h))
        return prev === next ? prev : next
      })
    }
    // Früher zusätzlich synchron + per Timer gemessen — bei jedem Registry-Update direkt nach
    // dem Einfügen neuer Widgets → erzwungener Reflow des ganzen Rasters (~200 ms beim Laden).
    // Der ResizeObserver meldet jede Höhenänderung nach dem Layout, inkl. initial nach observe().
    if (typeof ResizeObserver === 'undefined') {
      measure()
      return
    }
    const ro = new ResizeObserver(() => measure())
    ro.observe(el)
    return () => ro.disconnect()
  }, [zoom, containerWidth, plugins.length, gridGap, gridPadding, editMode, registryVersion])

  const handleLayoutChange = useCallback(
    (next: Layout[]) => {
      if (!editMode || !layoutPersistReadyRef.current) return
      if (layoutMode === 'phone') {
        next.forEach((item) => {
          const p = plugins.find((pr) => pr.instanceId === item.i)
          if (!p) return
          const boost = toFine(stackedRowBoost(p.pluginId), 0)
          const savedH = fromFine(Math.max(MIN_FINE, item.h - boost))
          if (p.layoutPhone?.h === savedH) return
          updatePluginLayoutPhone(item.i, { h: savedH })
        })
        return
      }
      const fromItem = (item: Layout) => ({
        x: fromFine(item.x),
        y: fromFine(item.y),
        w: fromFine(Math.max(MIN_FINE, item.w)),
        h: fromFine(Math.max(MIN_FINE, item.h)),
      })
      if (layoutMode === 'tablet') {
        next.forEach((item) => {
          const p = plugins.find((pr) => pr.instanceId === item.i)
          if (!p) return
          updatePluginLayoutTablet(item.i, fromItem(item))
        })
        return
      }
      next.forEach((item) => {
        const p = plugins.find((pr) => pr.instanceId === item.i)
        const prev = p?.layout ?? { x: 0, y: 0, w: 4, h: 4 }
        // Alte Mindestwerte aus dem gespeicherten Layout fallen weg — sie sperrten das Verkleinern.
        const { minW: _minW, minH: _minH, ...rest } = prev
        void _minW
        void _minH
        updatePluginLayout(item.i, { ...rest, ...fromItem(item) })
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion intentionally re-binds the callback on registry change
    [editMode, layoutMode, plugins, registryVersion, updatePluginLayout, updatePluginLayoutPhone, updatePluginLayoutTablet]
  )

  if (plugins.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '16px' }}
        className="animate-fade-in">
        <div style={{ width: '80px', height: '80px', borderRadius: '20px', background: 'var(--surface)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <LayoutGrid size={36} style={{ color: 'var(--accent)' }} />
        </div>
        <div style={{ textAlign: 'center' }}>
          <p style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text)', margin: 0 }}>{t(locale, 'noWidgets')}</p>
          <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginTop: '6px' }}>{t(locale, 'noWidgetsHint')}</p>
        </div>
      </div>
    )
  }

  return (
    // Clip horizontal layout overflow from the widened pre-scale track (100/zoom %).
    // Do not cap that track with maxWidth: 100% — that breaks zoom < 1 (dead band on the right).
    <div
      style={{
        width: '100%',
        minWidth: 0,
        overflowX: zoom !== 1 ? 'hidden' : undefined,
        height: zoom !== 1 && scaledWrapHeight != null ? scaledWrapHeight : undefined,
        minHeight: zoom !== 1 ? 0 : undefined,
      }}
    >
      <div
        ref={scaleInnerRef}
        style={{
          transformOrigin: 'top left',
          transform: `scale(${zoom})`,
          width: zoom !== 1 ? `${100 / zoom}%` : '100%',
          minWidth: 0,
          boxSizing: 'border-box',
          transition: 'transform 0.2s ease',
        }}
      >
      <div style={{ padding: `${gridPadding}px`, width: '100%', minWidth: 0, boxSizing: 'border-box' }} className="animate-fade-in">
        {editMode && (
          <div style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 14px', borderRadius: '10px', background: 'var(--accent)18', border: '1px solid var(--accent)40', color: 'var(--accent)', fontSize: '13px' }}>
            <span>✏️</span>
            <span>
              {layoutMode === 'phone' ? t(locale, 'mobileStackHint') : layoutMode === 'tablet' ? t(locale, 'tabletLayoutHint') : t(locale, 'editModeHint')}
            </span>
          </div>
        )}

        <div ref={measureRef} style={{ width: '100%', minWidth: 0, overflowX: 'clip' }}>
        {/* Kein key={layoutMode}: ein Remount würde beim Breakpoint-Wechsel ALLE
            Widgets neu mounten (jedes lädt seine Daten neu). RGL übernimmt
            layout/cols als kontrollierte Props; das rAF-Gate in
            layoutPersistReadyRef blockt das Persistieren während des Wechsels. */}
        <GridLayout
          className="layout"
          layout={gridLayout}
          cols={gridCols}
          rowHeight={fineRowHeight(gap)}
          width={containerWidth + gap}
          compactType={isPhone ? null : 'vertical'}
          isDraggable={editMode && !isPhone}
          isResizable={editMode}
          onLayoutChange={handleLayoutChange}
          margin={[0, 0]}
          containerPadding={[0, 0]}
          draggableHandle=".drag-handle"
          resizeHandles={['se', 's', 'e']}
        >
          {plugins.map((instance) => (
            // Abstand als Innenrand rechts/unten: das Feinraster läuft ohne RGL-margin (lib/gridUnits).
            <div key={instance.instanceId} style={{ height: '100%', width: '100%', minHeight: 0, minWidth: 0, boxSizing: 'border-box', padding: `0 ${gap}px ${gap}px 0` }}>
              <WidgetWrapper instance={instance} editMode={editMode} layoutMode={layoutMode} />
            </div>
          ))}
        </GridLayout>
        </div>

        <style>{`
          .react-grid-item.react-grid-placeholder {
            background: var(--accent) !important;
            background-clip: content-box !important;
            box-sizing: border-box !important;
            padding: 0 ${gap}px ${gap}px 0 !important;
            opacity: 0.12 !important;
            border-radius: 14px !important;
          }
          .react-resizable-handle-se {
            right: ${gap}px !important;
            bottom: ${gap}px !important;
          }
          .react-resizable-handle {
            opacity: ${editMode ? '0.7' : '0'} !important;
            transition: opacity 0.2s;
            z-index: 20 !important;
          }
          .react-resizable-handle::after {
            border-color: var(--accent) !important;
          }
          /* South handle - bottom center */
          .react-resizable-handle-s {
            bottom: ${gap}px !important;
            left: calc(50% - ${gap / 2}px) !important;
            margin-left: -10px !important;
            cursor: s-resize !important;
            width: 20px !important;
            height: 10px !important;
          }
          /* East handle - right center */
          .react-resizable-handle-e {
            right: ${gap}px !important;
            top: calc(50% - ${gap / 2}px) !important;
            margin-top: -10px !important;
            cursor: e-resize !important;
            width: 10px !important;
            height: 20px !important;
          }
        `}</style>
      </div>
      </div>
    </div>
  )
}
