import { vi, describe, it, expect, beforeEach } from 'vite-plus/test'
import { LAYERS } from '@/utils/layer-by-size'

const TICKS = [
  '{"d":"M40,40L40,0C27,0,13,0,0,0C0,13,0,27,0,40l40,0Z","color":{"r":200,"g":30,"b":30},"offset":{"x":0.0,"y":0.0}}',
  '{"d":"M64,40c0-13,0-27,0-40C56,0,48,0,40,0l0,40l24,0ZM44,20c0-5,0-11,0-16c5,0,11,0,16,0c0,5,0,11,0,16c-5,0-11,0-16,0Z","color":{"r":240,"g":240,"b":240},"offset":{"x":0.0,"y":0.0}}',
  '{"d":"M44,20c5,0,11,0,16,0c0-5,0-11,0-16C55,4,49,4,44,4c0,5,0,11,0,16Z","color":{"r":30,"g":160,"b":30},"offset":{"x":0.0,"y":0.0}}',
  '{"d":"M40,40L0,40c0,8,0,16,0,24c13,0,27,0,40,0l0-24ZM4,58c0-5,0-9,0-14c5,0,9,0,14,0c0,5,0,9,0,14c-5,0-9,0-14,0Z","color":{"r":211,"g":211,"b":211},"offset":{"x":0.0,"y":0.0}}',
  '{"d":"M64,40L40,40l0,24c8,0,16,0,24,0c0-8,0-16,0-24Z","color":{"r":30,"g":30,"b":200},"offset":{"x":0.0,"y":0.0}}',
  '{"d":"M4,58c5,0,9,0,14,0c0-5,0-9,0-14c-5,0-9,0-14,0c0,5,0,9,0,14Z","color":{"r":220,"g":200,"b":20},"offset":{"x":0.0,"y":0.0}}',
  'complete'
]

const { mock_converter } = vi.hoisted(() => ({
  mock_converter: {
    free: vi.fn(),
    init: vi.fn(),
    tick: vi.fn(),
    progress: vi.fn(() => 50)
  }
}))

vi.mock('@/wasm/tracer.js', () => ({
  default: vi.fn(() => Promise.resolve()),
  ColorImageConverter: { new_with_string: vi.fn(() => mock_converter) },
  init_panic_hook: vi.fn()
}))

global.self = { postMessage: vi.fn(), addEventListener: vi.fn() }

const { make_trace } = await import('@/workers/tracer')
const { make_cutout_path, sort_cutouts_into_layers, cutout_area } =
  await import('@/use/vectorize')

const trace = () => {
  TICKS.forEach(t => mock_converter.tick.mockReturnValueOnce(t))
  make_trace({
    data: {
      image_data: {
        width: 64,
        height: 64,
        data: new Uint8ClampedArray(64 * 64 * 4)
      }
    }
  })
  return vi
    .mocked(self.postMessage)
    .mock.calls.map(([message]) => message)
    .filter(message => message.type === 'path')
    .map(message =>
      make_cutout_path({ ...message.path, progress: message.progress })
    )
}

describe('tracer worker to cutouts layers', () => {
  beforeEach(() => vi.mocked(self.postMessage).mockClear())

  it('turns each traced cell into a path in one cutouts symbol', () => {
    const paths = trace()
    const layers = sort_cutouts_into_layers(
      { cutout: paths, width: 64, height: 64 },
      '/+1/posters/1'
    )
    const symbols = Object.values(layers)
    expect(paths).toHaveLength(6)
    expect(symbols.length).toBeGreaterThan(1)
    symbols.forEach(symbol => {
      expect(symbol.getAttribute('itemtype')).toBe(
        'https://realness.online/cutouts'
      )
      expect(symbol.getAttribute('viewBox')).toBe('0 0 64 64')
    })
    const placed = symbols.flatMap(symbol => [
      ...symbol.querySelectorAll('path')
    ])
    expect(placed).toHaveLength(6)
    expect(new Set(placed).size).toBe(6)
  })

  it('puts larger cells in lower layers', () => {
    const layers = sort_cutouts_into_layers(
      { cutout: trace(), width: 64, height: 64 },
      '/+1/posters/1'
    )
    const smallest_per_layer = LAYERS.toReversed()
      .filter(name => layers[name])
      .map(name =>
        Math.min(...[...layers[name].querySelectorAll('path')].map(cutout_area))
      )
    const largest_per_layer = LAYERS.toReversed()
      .filter(name => layers[name])
      .map(name =>
        Math.max(...[...layers[name].querySelectorAll('path')].map(cutout_area))
      )
    smallest_per_layer
      .slice(0, -1)
      .forEach((smallest, i) =>
        expect(smallest).toBeGreaterThanOrEqual(largest_per_layer[i + 1])
      )
  })
})
