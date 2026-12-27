import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { N64_COLOR, N64Dot, errorText, fmtTime, n64Conn, n64Str, postN64, useN64 } from '../_shared/node64-ui'

const MENU_WIDTH = 230
const MENU_HEIGHT = 120
const MARGIN = 8

/** Auswahl wie in Node64: 10 Minuten oder bis zum Wiedereinschalten (0). */
const CHOICES = [
  { minutes: 10, label: 'pause_for_10' },
  { minutes: 0, label: 'pause_until_resume' },
] as const

const btnStyle: CSSProperties = {
  border: '1px solid var(--border)',
  background: 'var(--surface)',
  color: 'var(--text)',
  borderRadius: 6,
  padding: '2px 8px',
  fontSize: 11,
  whiteSpace: 'nowrap',
  flex: 'none',
}

/** Unter dem Knopf, sonst darüber; immer ganz im Fenster. */
function menuPosition(button: HTMLElement): { left: number; top: number } {
  const r = button.getBoundingClientRect()
  const left = Math.max(MARGIN, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - MARGIN))
  const fitsBelow = r.bottom + MENU_HEIGHT + MARGIN <= window.innerHeight
  return { left, top: fitsBelow ? r.bottom + 4 : Math.max(MARGIN, r.top - MENU_HEIGHT - 4) }
}

function PauseMenu(props: {
  position: { left: number; top: number }
  hasAdminKey: boolean
  anchor: HTMLElement | null
  onPick: (minutes: number) => void
  onClose: () => void
}) {
  const { position, hasAdminKey, anchor, onPick, onClose } = props
  const { t } = useN64()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!ref.current?.contains(target) && !anchor?.contains(target)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('resize', onClose)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={t('pause_blocking')}
      style={{
        position: 'fixed',
        ...position,
        width: MENU_WIDTH,
        boxSizing: 'border-box',
        zIndex: 9999,
        padding: 8,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        background: 'var(--surface, #1b1b1f)',
        color: 'var(--text)',
        border: '1px solid var(--border)',
        borderRadius: 10,
        boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
        fontSize: 13,
      }}
    >
      <strong style={{ fontSize: 12 }}>{t('pause_blocking')}</strong>
      {hasAdminKey ? (
        CHOICES.map((c, i) => (
          <button
            key={c.minutes}
            type="button"
            autoFocus={i === 0}
            onClick={() => onPick(c.minutes)}
            style={{ ...btnStyle, fontSize: 13, padding: '6px 10px', textAlign: 'left', cursor: 'pointer' }}
          >
            {t(c.label)}
          </button>
        ))
      ) : (
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t('needs_admin_key')}</span>
      )}
    </div>,
    document.body,
  )
}

/** Filterzustand mit Knopf: pausieren (Auswahlfenster) oder wieder einschalten. */
export function PauseControl(props: {
  pluginId: string
  config: Record<string, unknown>
  paused: boolean
  pausedUntil: string
  onChanged: () => Promise<void>
  onError: (message: string) => void
}) {
  const { pluginId, config, paused, pausedUntil, onChanged, onError } = props
  const { t, locale } = useN64()
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const adminKey = n64Str(config.adminKey)
  const status = !paused
    ? t('filter_active')
    : pausedUntil
      ? t('paused_until', { t: fmtTime(pausedUntil, locale) })
      : t('filter_paused')

  async function send(body: { action: 'pause'; minutes: number } | { action: 'resume' }) {
    setMenu(null)
    setBusy(true)
    onError('')
    const res = await postN64<{ ok?: boolean }>(pluginId, { ...n64Conn(config), adminKey, ...body })
    if (res.error) onError(`${t('action_failed')} ${errorText(res.error, t)}`)
    else await onChanged()
    setBusy(false)
  }

  function handleClick() {
    if (paused && adminKey) void send({ action: 'resume' })
    else setMenu(menu || !buttonRef.current ? null : menuPosition(buttonRef.current))
  }

  return (
    <span title={status} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, minWidth: 0 }}>
      <N64Dot color={paused ? N64_COLOR.warn : N64_COLOR.ok} />
      {paused ? (
        <span style={{ color: N64_COLOR.warn, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{status}</span>
      ) : null}
      <button
        ref={buttonRef}
        type="button"
        disabled={busy}
        aria-haspopup={paused ? undefined : 'dialog'}
        aria-expanded={paused ? undefined : Boolean(menu)}
        onClick={handleClick}
        style={{ ...btnStyle, cursor: busy ? 'wait' : 'pointer' }}
      >
        {paused ? `▶ ${t('resume')}` : `⏸ ${t('pause')}`}
      </button>
      {menu ? (
        <PauseMenu
          position={menu}
          hasAdminKey={Boolean(adminKey)}
          anchor={buttonRef.current}
          onPick={(minutes) => void send({ action: 'pause', minutes })}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </span>
  )
}
