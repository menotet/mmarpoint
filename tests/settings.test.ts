import { expect, test } from 'vitest'
import { DeckRenderer } from '../src/deck'
import { DEFAULTS, newDeckSource, parseSettings } from '../src/settings'

test('stored settings survive damage and unknown values', () => {
  expect(parseSettings(null)).toEqual(DEFAULTS)
  expect(parseSettings('{broken')).toEqual(DEFAULTS)
  expect(parseSettings('null')).toEqual(DEFAULTS)
  expect(parseSettings('{"snap":false,"codeSize":"big","other":1}')).toEqual({ ...DEFAULTS, snap: false })
  expect(parseSettings('{"codeSize":500}').codeSize).toBe(32)
})

test('new decks follow the settings', () => {
  const r = new DeckRenderer()
  expect(r.render(newDeckSource({ ...DEFAULTS })).width).toBe(1280)
  const deck = r.render(newDeckSource({ ...DEFAULTS, newTheme: 'gaia', newSize: '4:3', newPaginate: false }))
  expect([deck.width, deck.height]).toEqual([960, 720])
  expect(deck.slides[0].html).toContain('data-theme="gaia"')
  expect(deck.slides[0].html).not.toContain('data-marpit-pagination')
})
