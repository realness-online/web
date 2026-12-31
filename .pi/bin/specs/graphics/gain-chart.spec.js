import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gain_chart, unused } from '../../graphics/gain-chart.js'

const rows = [
  { label: 'Sep 22', times: 1, used: 0, cost: 6 },
  { label: 'Dec 8', times: 2.42, used: 0.99, cost: 11 },
  { label: 'Dec 15', times: 2.75, used: 0.74, cost: 15 }
]
const svg = gain_chart({ itemid: '/+1/projects/2/chart', title: 'Work & cost', rows })

test('measures unused headroom in units of the work done', () => {
  assert.equal(unused({ label: '', times: 1, used: 0.75, cost: 0 }), 1 / 3)
  assert.equal(unused({ label: '', times: 1, used: 0, cost: 0 }), 0)
})

test('colors only the gain above 1x', () => {
  assert.equal(svg.match(/fill="#74b9b9"/g)?.length, 2)
  assert.equal(svg.match(/fill="#ed8b8b"/g)?.length, 1)
})

test('outlines unused headroom only where the allowance is known', () => {
  assert.equal(svg.match(/fill="none" stroke="#a3a3a3" stroke-dasharray="2 2"/g)?.length, 2)
})

test('writes the numbers inside the bars, small and white', () => {
  assert.match(svg, /rotate\(90\)" font-size="9" fill="#ecebe4">2\.75x</)
  assert.match(svg, /font-size="9" fill="#ecebe4">\$15</)
})

test('keys each part with one word and escapes the title', () => {
  for (const word of ['Claude', 'Harness', 'Unused', 'DeepSeek']) assert.match(svg, new RegExp(`>${word}<`))
  assert.match(svg, />Work &amp; cost</)
})

test('draws no box when almost all of the allowance was used', () => {
  const full = gain_chart({ itemid: '/t', title: 't', rows: [{ label: 'a', times: 2, used: 0.99, cost: 1 }] })
  assert.doesNotMatch(full, /height="-/)
})
