/**
 * Feinraster für das Dashboard.
 *
 * Gespeichert wird weiterhin in Basis-Einheiten (12 Spalten, 48 px Zeilen) —
 * alte Layouts bleiben dadurch unverändert gültig. Das Raster arbeitet intern
 * mit GRID_FINE Teilschritten je Basis-Einheit; gespeichert werden dann
 * Viertel-Werte (z. B. w = 2.25).
 */
export const GRID_FINE = 4
export const BASE_COLS = 12
export const BASE_ROW_HEIGHT = 48
export const FINE_COLS = BASE_COLS * GRID_FINE

/** Kleinste Kachel in Feinschritten (Breite und Höhe). */
export const MIN_FINE = 1

/** Basis-Einheit → Feinschritte (ganzzahlig). */
export function toFine(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  const base = Number.isFinite(n) ? n : fallback
  return Math.round(base * GRID_FINE)
}

/** Feinschritte → Basis-Einheit (Viertel-Werte, exakt darstellbar). */
export function fromFine(v: number): number {
  return Math.round(v) / GRID_FINE
}

/**
 * Zeilenhöhe im Feinraster. Das Raster läuft ohne RGL-Abstände (margin 0);
 * der Abstand wird pro Kachel als Innenrand rechts/unten abgezogen. So bleibt
 * eine Basis-Zeile exakt so hoch wie vorher: h·48 + (h−1)·gap.
 */
export function fineRowHeight(gap: number): number {
  return (BASE_ROW_HEIGHT + Math.max(0, gap)) / GRID_FINE
}
