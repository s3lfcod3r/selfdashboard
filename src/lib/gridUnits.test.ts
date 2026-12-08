import { describe, expect, it } from 'vitest'
import { BASE_ROW_HEIGHT, FINE_COLS, GRID_FINE, fineRowHeight, fromFine, toFine } from './gridUnits'

describe('gridUnits', () => {
  it('rechnet alte ganzzahlige Layouts verlustfrei ins Feinraster um', () => {
    for (const v of [0, 1, 3, 4, 12, 27]) {
      expect(fromFine(toFine(v, 0))).toBe(v)
    }
  })

  it('speichert Feinschritte als exakte Viertel-Werte', () => {
    expect(fromFine(9)).toBe(2.25)
    expect(toFine(2.25, 0)).toBe(9)
    expect(toFine(2.3, 0)).toBe(9)
  })

  it('nutzt den Ersatzwert bei ungültigen Eingaben', () => {
    expect(toFine(undefined, 4)).toBe(4 * GRID_FINE)
    expect(toFine('x', 0)).toBe(0)
  })

  it('hält die sichtbare Höhe einer Basis-Zeile gleich (h·48 + (h−1)·gap)', () => {
    for (const gap of [0, 8, 16, 32]) {
      for (const h of [1, 4, 9]) {
        const oldPx = h * BASE_ROW_HEIGHT + (h - 1) * gap
        // Feinraster: margin 0, Abstand als Innenrand unten abgezogen
        const newPx = toFine(h, 0) * fineRowHeight(gap) - gap
        expect(newPx).toBeCloseTo(oldPx, 6)
      }
    }
  })

  it('hat 48 Spalten', () => {
    expect(FINE_COLS).toBe(48)
  })
})
