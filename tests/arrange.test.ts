import { expect, test } from 'vitest'
import { arrange } from '../src/arrange'

const area = { x: 0, y: 0, w: 1000, h: 500 }
const boxes = [{ x: 300, y: 10, w: 100, h: 40 }, { x: 0, y: 100, w: 50, h: 60 }, { x: 90, y: 300, w: 10, h: 100 }]

test('alignment uses the outer edges of the selection, or the slide for one box', () => {
  expect(arrange(boxes, 'left', area).map((b) => b.x)).toEqual([0, 0, 0])
  expect(arrange(boxes, 'right', area).map((b) => b.x + b.w)).toEqual([400, 400, 400])
  expect(arrange(boxes, 'middle', area).map((b) => b.y + b.h / 2)).toEqual([205, 205, 205])
  expect(arrange(boxes.slice(0, 1), 'center', area)[0]).toEqual({ x: 450, y: 10, w: 100, h: 40 })
})

test('distribution makes the gaps equal, keeps the ends and the order given', () => {
  expect(arrange(boxes, 'hspace', area).map((b) => b.x)).toEqual([300, 0, 170])
  expect(arrange(boxes, 'vspace', area).map((b) => b.y)).toEqual([10, 145, 300])
  expect(arrange(boxes.slice(0, 2), 'hspace', area)).toEqual(boxes.slice(0, 2))
})
