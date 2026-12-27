'use client'

import { useEffect, useRef, useState } from 'react'
import { useDashboardStore } from '@/lib/store'
import { t } from '@/lib/i18n'
import { Portal } from '@/components/ui/Portal'

/** Sperrzeit des zweiten Knopfs: ein Doppelklick darf nicht beide Schritte auslösen. */
const ARM_DELAY_MS = 700

interface Props {
  /** Schritt 1: was gelöscht wird, z. B. „Kachel … entfernen?“ */
  question: string
  /** Schritt 1: was dabei verloren geht */
  hint: string
  onConfirm: () => void
  onCancel: () => void
}

/** Zweistufige Rückfrage vor dem Löschen. Escape, Klick daneben und Abbrechen löschen nichts. */
export function ConfirmTwiceDialog({ question, hint, onConfirm, onCancel }: Props) {
  const locale = useDashboardStore((s) => s.locale)
  const [step, setStep] = useState<1 | 2>(1)
  const [armed, setArmed] = useState(true)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const onCancelRef = useRef(onCancel)
  useEffect(() => {
    onCancelRef.current = onCancel
  }, [onCancel])

  useEffect(() => {
    if (step === 1) return
    // Fokus zurück auf „Abbrechen“ (Schritt 1: autoFocus), damit Enter nichts löscht.
    cancelRef.current?.focus()
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS)
    return () => clearTimeout(timer)
  }, [step])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onCancelRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const handleNext = () => {
    if (step === 1) {
      setArmed(false)
      setStep(2)
      return
    }
    if (armed) onConfirm()
  }

  return (
    <Portal>
      <div
        onClick={onCancel}
        style={{
          position: 'fixed', inset: 0, zIndex: 100000, padding: '1rem',
          background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label={question}
          onClick={(e) => e.stopPropagation()}
          style={{
            width: '100%', maxWidth: '380px', background: 'var(--surface)', color: 'var(--text)',
            border: '1px solid var(--border)', borderRadius: '12px', padding: '18px',
            boxShadow: '0 16px 48px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '10px',
          }}
        >
          <p style={{ margin: 0, fontSize: '15px', fontWeight: 700, overflowWrap: 'anywhere' }}>{question}</p>
          <p
            aria-live="polite"
            style={{ margin: 0, fontSize: '13px', color: step === 2 ? '#ef4444' : 'var(--text-muted)', fontWeight: step === 2 ? 700 : 400 }}
          >
            {step === 2 ? t(locale, 'confirmDeleteSure') : hint}
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button ref={cancelRef} autoFocus type="button" className="btn-ghost" onClick={onCancel}>
              {t(locale, 'cancel')}
            </button>
            <button
              type="button"
              onClick={handleNext}
              disabled={!armed}
              style={{
                background: step === 2 ? '#dc2626' : 'transparent', color: step === 2 ? '#fff' : '#ef4444',
                border: '1px solid #dc2626', borderRadius: '8px', padding: '7px 14px',
                fontSize: '13px', fontWeight: 600, cursor: armed ? 'pointer' : 'default', opacity: armed ? 1 : 0.5,
              }}
            >
              {t(locale, step === 2 ? 'confirmDeleteFinal' : 'confirmDeleteNext')}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  )
}
