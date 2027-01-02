import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { defineComponent } from 'vue'
import { save_poster_to_vault } from '@/utils/poster-vault'
import { mount } from '@vue/test-utils'

import {
  use,
  resize_image,
  make_path,
  make_cutout_path,
  clone_tracer_path,
  sort_cutouts_into_layers,
  cutout_area,
  layer_by_size,
  resize_to_blob,
  save_poster
} from '@/use/vectorize'

vi.mock('@/use/path', () => ({
  create_path_element: vi.fn(() => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    return path
  })
}))

vi.mock('@/use/poster', () => ({
  is_vector: vi.fn(vector => {
    return (
      vector && vector.light && vector.regular && vector.medium && vector.bold
    )
  })
}))

vi.mock('@/utils/itemid', () => ({
  use_filename_seam: vi.fn(),
  as_author: vi.fn(() => null),
  as_created_at: vi.fn(id => {
    const parts = id.split('/')
    return parts[parts.length - 1]
  }),
  as_query_id: vi.fn(id => id.replace(/\//g, '-')),
  as_path_parts: vi.fn(id => {
    if (!id || typeof id !== 'string') return []
    const path = id.split('/')
    if (path[0].length === 0) path.shift()
    return path
  }),
  as_layer_id: vi.fn((poster_id, layer) => {
    if (!poster_id || typeof poster_id !== 'string') return ''
    const parts = poster_id.split('/')
    const author = parts[1]
    const created = parts[3]
    if (!author || !created) return ''
    return `/${author}/${layer}/${created}`
  })
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn()
  })
}))

/** The vault file save_poster wrote last. */
const saved_file = async () =>
  vi.mocked(save_poster_to_vault).mock.calls.at(-1)[1].html()

vi.mock('@/utils/poster-base', () => ({
  poster_base_from_html: (id, { layers }) => {
    const names = Object.keys(layers)
    const groups = names.map(name => `<g itemprop="${name}"></g>`).join('')
    return `<svg itemid="${id}">${names.length ? `<g itemprop="layers">${groups}</g>` : ''}</svg>`
  }
}))

vi.mock('@/utils/poster-vault', () => ({
  save_poster_to_vault: vi.fn().mockResolvedValue('')
}))

vi.mock('@/use/poster-vault', () => ({
  default_poster_vault: vi.fn(() => ({}))
}))

vi.mock('@/persistence/Queue', () => ({
  add: vi.fn().mockResolvedValue(undefined),
  get_all: vi.fn().mockResolvedValue([]),
  get_next: vi.fn().mockResolvedValue(null),
  update: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('@/utils/algorithms', () => {
  const mock_mutex = {
    lock: vi.fn().mockResolvedValue(undefined),
    unlock: vi.fn()
  }
  return {
    mutex_for: vi.fn(() => mock_mutex)
  }
})

const mock_poster_constructor = vi.fn()
const mock_shadow_constructor = vi.fn()
const mock_cutout_constructor = vi.fn()

vi.mock('@/persistence/Storage', () => ({
  Me: class {
    async save() {
      return Promise.resolve()
    }
  },
  Poster: class {
    constructor(id) {
      mock_poster_constructor(id)
      this.id = id
    }
    async save() {
      return Promise.resolve()
    }
    async optimize() {
      return Promise.resolve()
    }
  },
  Shadow: class {
    constructor(id) {
      mock_shadow_constructor(id)
      this.id = id
    }
    async save() {
      return Promise.resolve()
    }
  },
  Cutout: class {
    constructor(id) {
      mock_cutout_constructor(id)
      this.id = id
    }
    async save() {
      return Promise.resolve()
    }
  }
}))

vi.mock('@/utils/numbers', () => ({
  to_kb: vi.fn(obj => Math.round(JSON.stringify(obj).length / 1024)),
  IMAGE: {
    TARGET_SIZE: 512
  }
}))

vi.mock('@/utils/item', () => ({
  get_item: vi.fn((html, id) => ({
    light: document.createElementNS('http://www.w3.org/2000/svg', 'path'),
    regular: document.createElementNS('http://www.w3.org/2000/svg', 'path'),
    medium: document.createElementNS('http://www.w3.org/2000/svg', 'path'),
    bold: document.createElementNS('http://www.w3.org/2000/svg', 'path'),
    cutout: []
  }))
}))

const localStorageMock = {
  me: '/+14151234356'
}
Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true
})

global.URL.createObjectURL = vi.fn(() => 'blob:mock-url')
global.URL.revokeObjectURL = vi.fn()
global.Image = class {
  constructor() {
    this._src = ''
    this._onload = null
    this._onerror = null
    this.width = 1000
    this.height = 1000
  }
  set src(value) {
    this._src = value
    if (value && this._onload) {
      const result = this._onload()
      if (result && typeof result.then === 'function') {
        result.catch(() => {})
      }
    }
  }
  get src() {
    return this._src || ''
  }
  set onload(handler) {
    this._onload = handler
    if (this._src && handler) {
      const result = this._onload()
      if (result && typeof result.then === 'function') {
        result.catch(() => {})
      }
    }
  }
  get onload() {
    return this._onload
  }
  set onerror(handler) {
    this._onerror = handler
  }
  get onerror() {
    return this._onerror
  }
}
global.createImageBitmap = vi.fn(() =>
  Promise.resolve({ width: 1000, height: 1000, close: vi.fn() })
)
global.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width
    this.height = height
  }
  getContext() {
    return {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(512 * 512 * 4),
        width: 512,
        height: 512
      })),
      putImageData: vi.fn()
    }
  }
}

const with_setup = composable => {
  let result
  const app = defineComponent({
    setup() {
      result = composable()
      return () => {}
    }
  })
  const wrapper = mount(app)
  return { instance: result, wrapper }
}

describe('vectorize composable', () => {
  let vectorize_instance

  beforeEach(async () => {
    vi.clearAllMocks()

    const Queue = await import('@/persistence/Queue')
    Queue.get_all.mockResolvedValue([])
    Queue.get_next.mockResolvedValue(null)

    const result = with_setup(() => use())
    vectorize_instance = result.instance
  })

  afterEach(() => {
    if (vectorize_instance) {
      vectorize_instance.working.value = false
      if (vectorize_instance.vectorizer)
        vectorize_instance.vectorizer.value = null
      if (vectorize_instance.gradienter)
        vectorize_instance.gradienter.value = null
      if (vectorize_instance.tracer) vectorize_instance.tracer.value = null
      vectorize_instance.reset?.()
    }
    localStorage.me = '/+14151234356'
    vi.clearAllMocks()
  })

  describe('camera functions', () => {
    it('select_photo removes capture attribute and clicks picker', () => {
      const mock_picker = {
        removeAttribute: vi.fn(),
        setAttribute: vi.fn(),
        click: vi.fn()
      }
      vectorize_instance.image_picker.value = mock_picker

      vectorize_instance.select_photo()

      expect(mock_picker.removeAttribute).toHaveBeenCalledWith('capture')
      expect(mock_picker.click).toHaveBeenCalled()
    })

    it('open_selfie_camera sets capture to user and clicks picker', () => {
      const mock_picker = {
        setAttribute: vi.fn(),
        click: vi.fn()
      }
      vectorize_instance.image_picker.value = mock_picker

      vectorize_instance.open_selfie_camera()

      expect(mock_picker.setAttribute).toHaveBeenCalledWith('capture', 'user')
      expect(mock_picker.click).toHaveBeenCalled()
    })

    it('open_camera sets capture to environment and clicks picker', () => {
      const mock_picker = {
        setAttribute: vi.fn(),
        click: vi.fn()
      }
      vectorize_instance.image_picker.value = mock_picker

      vectorize_instance.open_camera()

      expect(mock_picker.setAttribute).toHaveBeenCalledWith(
        'capture',
        'environment'
      )
      expect(mock_picker.click).toHaveBeenCalled()
    })
  })

  describe('vectorize', () => {
    beforeEach(() => {
      global.Worker = vi.fn(function () {
        return {
          addEventListener: vi.fn(),
          postMessage: vi.fn(),
          terminate: vi.fn()
        }
      })
      global.createImageBitmap = vi.fn(() =>
        Promise.resolve({
          width: 1000,
          height: 1000,
          close: vi.fn()
        })
      )
      vectorize_instance.mount_workers()
    })

    it('processes image file', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })

      await vectorize_instance.vectorize(file)

      expect(vectorize_instance.vectorizer.value.postMessage).toHaveBeenCalled()
    })

    it('handles SVG files', async () => {
      const svg_content = '<svg><rect width="100" height="100"/></svg>'
      const file = new File([svg_content], 'test.svg', {
        type: 'image/svg+xml'
      })

      await vectorize_instance.vectorize(file)

      expect(vectorize_instance.vectorizer.value.postMessage).toHaveBeenCalled()
    })
  })

  describe('worker error handling', () => {
    let created_workers

    beforeEach(() => {
      created_workers = []
      global.Worker = vi.fn(function () {
        const instance = {
          addEventListener: vi.fn(),
          postMessage: vi.fn(),
          terminate: vi.fn(),
          removeEventListener: vi.fn()
        }
        created_workers.push(instance)
        return instance
      })
      global.createImageBitmap = vi.fn(() =>
        Promise.resolve({
          width: 1000,
          height: 1000,
          close: vi.fn()
        })
      )
      vectorize_instance.mount_workers()
    })

    const itemid = '/+14151234356/posters/1770000000000'

    it('vectorized handler fails the item and continues the queue on an error reply, instead of throwing', async () => {
      const Queue = await import('@/persistence/Queue')
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      const vectorized_handler =
        created_workers[0].addEventListener.mock.calls[0][1]
      const console_error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})

      await expect(
        vectorized_handler({ data: { error: 'trace failed' } })
      ).resolves.toBeUndefined()

      expect(Queue.update).toHaveBeenCalledWith(itemid, { status: 'error' })
      expect(vectorize_instance.is_processing.value).toBe(false)
      expect(vectorize_instance.current_processing.value).toBeNull()
      expect(console_error).toHaveBeenCalled()
      console_error.mockRestore()
    })

    it('waits for cutout paths to render their d before capturing for the optimizer', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      const traced_handler =
        created_workers[2].addEventListener.mock.calls[0][1]
      const optimizer_worker = created_workers[3]

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      group.setAttribute('itemprop', 'new_cutouts')
      const cutout_path = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'path'
      )
      cutout_path.setAttribute('itemprop', 'cutout')
      group.appendChild(cutout_path)
      svg.appendChild(group)

      let lookups = 0
      vi.spyOn(document, 'getElementById').mockImplementation(() => {
        lookups += 1
        if (lookups > 1) cutout_path.setAttribute('d', 'M 0 0 L 10 10')
        return svg
      })

      vectorize_instance.new_vector.value = {
        id: itemid,
        light: {},
        regular: {},
        medium: {},
        bold: {},
        cutout: [cutout_path]
      }
      vectorize_instance.new_gradients.value = [{ color: 'red' }]

      await traced_handler({ data: { type: 'complete' } })

      const posted = optimizer_worker.postMessage.mock.calls.at(-1)[0]
      expect(posted.route).toBe('optimize:vector')
      expect(posted.vector).toContain('d="M 0 0 L 10 10"')
    })

    it('gradientized handler logs and does not throw on an error reply', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      const gradientized_handler =
        created_workers[1].addEventListener.mock.calls[0][1]
      const console_error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})

      expect(() =>
        gradientized_handler({ data: { error: 'gradient failed' } })
      ).not.toThrow()

      expect(console_error).toHaveBeenCalled()
      expect(vectorize_instance.new_gradients.value).toBeNull()
      console_error.mockRestore()
    })

    it('drops the finished item and records the poster once it is optimized', async () => {
      const Queue = await import('@/persistence/Queue')
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)
      vectorize_instance.new_vector.value = {
        id: itemid,
        light: {},
        regular: {},
        medium: {},
        bold: {}
      }

      const optimized_handler =
        created_workers[3].addEventListener.mock.calls[0][1]

      const poster = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
      )
      poster.setAttribute('itemid', itemid)
      for (const layer of [
        'shadows',
        'sediment',
        'sand',
        'gravel',
        'rocks',
        'boulders'
      ]) {
        const symbol = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'symbol'
        )
        symbol.setAttribute('itemid', itemid.replace('/posters/', `/${layer}/`))
        symbol.innerHTML = '<path d="M0 0" />'
        poster.appendChild(symbol)
      }
      document.body.appendChild(poster)

      try {
        await optimized_handler({
          data: {
            vector: '<svg itemid="' + itemid + '"><path /></svg>'
          }
        })

        expect(vi.mocked(save_poster_to_vault)).toHaveBeenCalledWith(
          itemid,
          expect.anything()
        )
        expect(Queue.remove).toHaveBeenCalledWith(itemid)
        expect(vectorize_instance.is_processing.value).toBe(false)
        expect(vectorize_instance.current_processing.value).toBeNull()
      } finally {
        poster.remove()
      }
    })

    it('leaves the optimized handler alone with nothing in flight', async () => {
      const optimized_handler =
        created_workers[3].addEventListener.mock.calls[0][1]

      await expect(
        optimized_handler({ data: { vector: '<svg />' } })
      ).resolves.toBeUndefined()
    })

    it('resizes a blob that already came pre-resized', async () => {
      const blob = new Blob(['pre'], { type: 'image/jpeg' })

      await vectorize_instance.vectorize(blob, itemid)

      expect(vectorize_instance.current_processing.value).toBeNull()
    })

    it('mounts workers on demand when vectorizing starts', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })

      await vectorize_instance.vectorize(file, null)

      expect(created_workers.length).toBeGreaterThan(0)
    })

    it('optimized handler fails the item and continues the queue on an error reply, instead of throwing', async () => {
      const Queue = await import('@/persistence/Queue')
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)
      vectorize_instance.new_vector.value = {
        id: itemid,
        light: {},
        regular: {},
        medium: {},
        bold: {}
      }

      const optimized_handler =
        created_workers[3].addEventListener.mock.calls[0][1]
      const console_error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})

      await expect(
        optimized_handler({ data: { error: 'optimize failed' } })
      ).resolves.toBeUndefined()

      expect(Queue.update).toHaveBeenCalledWith(itemid, { status: 'error' })
      expect(vectorize_instance.is_processing.value).toBe(false)
      expect(vectorize_instance.current_processing.value).toBeNull()
      expect(console_error).toHaveBeenCalled()
      console_error.mockRestore()
    })
  })

  describe('tracer progress and paths', () => {
    let created_workers
    const itemid = '/+14151234356/posters/1770000000000'

    beforeEach(async () => {
      created_workers = []
      global.Worker = vi.fn(function () {
        const instance = {
          addEventListener: vi.fn(),
          postMessage: vi.fn(),
          terminate: vi.fn(),
          removeEventListener: vi.fn()
        }
        created_workers.push(instance)
        return instance
      })
      global.createImageBitmap = vi.fn(() =>
        Promise.resolve({ width: 1000, height: 1000, close: vi.fn() })
      )
      vectorize_instance.mount_workers()
    })

    const traced_handler = () =>
      created_workers[2].addEventListener.mock.calls[0][1]

    it('records a progress tick from the tracer', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      await traced_handler()({ data: { type: 'progress', progress: 42 } })

      expect(vectorize_instance.progress.value).toBe(42)
    })

    it('buffers a cutout path that arrives before the vector is ready', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      await traced_handler()({
        data: {
          type: 'path',
          progress: 10,
          path: {
            d: 'M0 0 L1 1',
            color: { r: 1, g: 2, b: 3 },
            offset: { x: 0, y: 0 }
          }
        }
      })
      const cid = await import('@/use/vectorize/state').then(
        m => m.current_item_id
      )
      expect(cid.value).toBe(itemid)
    })

    it('notes completion that arrives before the vector is ready', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      await expect(
        traced_handler()({ data: { type: 'complete' } })
      ).resolves.toBeUndefined()
    })

    it('logs a tracer error without stopping the pipeline', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      await traced_handler()({ data: { type: 'error', error: 'trace died' } })

      expect(error).toHaveBeenCalledWith('Tracer error:', 'trace died')
      error.mockRestore()
    })

    it('accepts a tracer error passed as an Error instance', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      await traced_handler()({
        data: { type: 'error', error: new Error('bad shape') }
      })

      expect(error).toHaveBeenCalledWith('Tracer error:', 'bad shape')
      error.mockRestore()
    })

    it('ignores a tracer message that is not a known type', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)

      await expect(
        traced_handler()({ data: { type: 'unknown', progress: 1 } })
      ).resolves.toBeUndefined()
    })

    it('ignores worker replies after the composable unmounted', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })
      await vectorize_instance.vectorize(file, itemid)
      vectorize_instance.unmount()

      await expect(
        traced_handler()({ data: { type: 'progress', progress: 99 } })
      ).resolves.toBeUndefined()
      expect(vectorize_instance.progress.value).not.toBe(99)
    })
  })

  describe('add_to_queue', () => {
    beforeEach(async () => {
      global.Worker = vi.fn(function () {
        return {
          addEventListener: vi.fn(),
          postMessage: vi.fn(),
          terminate: vi.fn(),
          removeEventListener: vi.fn()
        }
      })
      global.createImageBitmap = vi.fn(() =>
        Promise.resolve({
          width: 1000,
          height: 1000,
          close: vi.fn()
        })
      )
      global.OffscreenCanvas = class {
        constructor(width, height) {
          this.width = width
          this.height = height
          this.convertToBlob = vi.fn(() =>
            Promise.resolve(new Blob(['test'], { type: 'image/jpeg' }))
          )
        }
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: vi.fn(() => ({
              data: new Uint8ClampedArray(512 * 512 * 4),
              width: 512,
              height: 512
            })),
            putImageData: vi.fn()
          }
        }
      }
      localStorage.me = '/user'
    })

    it('adds files to queue', async () => {
      const Queue = await import('@/persistence/Queue')
      const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })
      Object.defineProperty(file, 'size', { value: 1000 })

      await vectorize_instance.add_to_queue([file])

      expect(Queue.add).toHaveBeenCalled()
    })

    it('skips files larger than 200MB', async () => {
      const Queue = await import('@/persistence/Queue')
      const large_file = new File(['test'], 'large.jpg', { type: 'image/jpeg' })
      const max_size = 200 * 1024 * 1024
      Object.defineProperty(large_file, 'size', { value: max_size + 1 })
      const console_error = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})

      await vectorize_instance.add_to_queue([large_file])

      expect(Queue.add).not.toHaveBeenCalled()
      expect(console_error).toHaveBeenCalled()
      console_error.mockRestore()
    })
  })

  describe('reset', () => {
    it('resets all state', () => {
      vectorize_instance.source_image_url.value = 'blob:test-url'
      vectorize_instance.new_vector.value = {
        light: document.createElementNS('http://www.w3.org/2000/svg', 'path')
      }
      vectorize_instance.new_gradients.value = [{ color: 'red' }]
      vectorize_instance.progress.value = 50

      vectorize_instance.reset()

      expect(vectorize_instance.new_vector.value).toBe(null)
      expect(vectorize_instance.new_gradients.value).toBe(null)
      expect(vectorize_instance.progress.value).toBe(0)
      expect(vectorize_instance.source_image_url.value).toBe(null)
    })
  })
})

describe('exported utilities', () => {
  describe('make_path', () => {
    it('creates SVG path element with path data', () => {
      const path_data = { d: 'M 0 0 L 100 100' }
      const path = make_path(path_data)

      expect(path.getAttribute('d')).toBe('M 0 0 L 100 100')
      expect(path.style.fillRule).toBe('evenodd')
    })
  })

  describe('make_cutout_path', () => {
    it('creates cutout path with all attributes', () => {
      const path_data = {
        d: 'M 0 0 L 50 50',
        color: { r: 255, g: 0, b: 0 },
        offset: { x: 10, y: 20 },
        progress: 75
      }

      const path = make_cutout_path(path_data)

      expect(path.getAttribute('d')).toBe('M 0 0 L 50 50')
      expect(path.getAttribute('fill-opacity')).toBe('0.5')
      expect(path.getAttribute('data-progress')).toBe('75')
      expect(path.getAttribute('fill')).toBe('rgb(255, 0, 0)')
      expect(path.getAttribute('transform')).toBe('translate(10, 20)')
    })
  })

  describe('clone_tracer_path', () => {
    it('deep clones path data with nested objects', () => {
      const original = {
        d: 'M 0 0',
        color: { r: 255, g: 0, b: 0 },
        offset: { x: 10, y: 20 }
      }

      const cloned = clone_tracer_path(original)

      expect(cloned).not.toBe(original)
      expect(cloned.color).not.toBe(original.color)
      expect(cloned.offset).not.toBe(original.offset)
      expect(cloned).toEqual(original)
    })
  })

  describe('resize_image', () => {
    let mock_get_image_data

    beforeEach(() => {
      mock_get_image_data = vi.fn((x, y, width, height) => ({
        data: new Uint8ClampedArray(width * height * 4),
        width,
        height
      }))

      global.OffscreenCanvas = class {
        constructor(width, height) {
          this.width = width
          this.height = height
        }
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: mock_get_image_data
          }
        }
      }
    })

    it('resizes landscape image correctly', () => {
      const mock_image = {
        width: 2000,
        height: 1000
      }

      const image_data = resize_image(mock_image, 512)

      expect(image_data.width).toBe(1024)
      expect(image_data.height).toBe(512)
    })

    it('resizes portrait image correctly', () => {
      const mock_image = {
        width: 1000,
        height: 2000
      }

      const image_data = resize_image(mock_image, 512)

      expect(image_data.width).toBe(512)
      expect(image_data.height).toBe(1024)
    })

    it('maintains aspect ratio', () => {
      const mock_image = {
        width: 4000,
        height: 2000
      }

      const image_data = resize_image(mock_image, 512)
      const aspect_ratio = image_data.width / image_data.height
      const original_aspect_ratio = mock_image.width / mock_image.height

      expect(aspect_ratio).toBeCloseTo(original_aspect_ratio, 2)
    })
  })

  describe('resize_to_blob', () => {
    let mock_convert_to_blob

    beforeEach(() => {
      mock_convert_to_blob = vi.fn(() =>
        Promise.resolve(new Blob(['test'], { type: 'image/jpeg' }))
      )

      global.OffscreenCanvas = class {
        constructor(width, height) {
          this.width = width
          this.height = height
          this.convertToBlob = mock_convert_to_blob
        }
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: vi.fn(() => ({
              data: new Uint8ClampedArray(512 * 512 * 4),
              width: 512,
              height: 512
            })),
            putImageData: vi.fn()
          }
        }
      }

      global.createImageBitmap = vi.fn(() =>
        Promise.resolve({
          width: 1000,
          height: 1000,
          close: vi.fn()
        })
      )
      global.OffscreenCanvas = class {
        constructor(width, height) {
          this.width = width
          this.height = height
          this.convertToBlob = mock_convert_to_blob
        }
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: vi.fn(() => ({
              data: new Uint8ClampedArray(512 * 512 * 4),
              width: 512,
              height: 512
            })),
            putImageData: vi.fn()
          }
        }
      }
    })

    it('resizes regular image file to blob', async () => {
      const file = new File([''], 'test.jpg', { type: 'image/jpeg' })

      const result = await resize_to_blob(file)

      expect(result.blob).toBeInstanceOf(Blob)
      expect(result.width).toBeGreaterThan(0)
      expect(result.height).toBeGreaterThan(0)
    })

    it('rasterizes an SVG file into a jpeg blob', async () => {
      global.OffscreenCanvas = class {
        constructor(width, height) {
          this.width = width
          this.height = height
        }
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: vi.fn(() => ({
              data: new Uint8ClampedArray(512 * 512 * 4),
              width: 512,
              height: 512
            })),
            putImageData: vi.fn()
          }
        }
        convertToBlob() {
          return Promise.resolve(new Blob([''], { type: 'image/jpeg' }))
        }
      }
      const file = new File(['<svg width="10" height="10"/>'], 'art.svg', {
        type: 'image/svg+xml'
      })

      const result = await resize_to_blob(file)

      expect(result.blob).toBeInstanceOf(Blob)
      expect(result.width).toBe(512)
      expect(result.height).toBe(512)
    })

    it('loads formats the browser cannot decode through an img element', async () => {
      const file = new File([''], 'photo.tiff', { type: 'image/tiff' })

      const result = await resize_to_blob(file)

      expect(result.blob).toBeInstanceOf(Blob)
      expect(global.createImageBitmap).toHaveBeenCalled()
    })

    it('reports a decode failure by file name', async () => {
      global.Image = class {
        constructor() {
          this.width = 10
          this.height = 10
        }
        set src(value) {
          if (this.onerror) this.onerror()
        }
        set onload(handler) {}
        get onload() {
          return null
        }
        set onerror(handler) {
          this._onerror = handler
        }
        get onerror() {
          return this._onerror
        }
      }
      const file = new File([''], 'broken.bmp', { type: 'image/bmp' })

      await expect(resize_to_blob(file)).rejects.toThrow(
        'Failed to decode image: broken.bmp'
      )
    })

    it('wraps a bitmap failure with the file name and a suggestion', async () => {
      global.createImageBitmap = vi.fn(() =>
        Promise.reject(new Error('out of memory'))
      )
      const file = new File([''], 'huge.jpg', { type: 'image/jpeg' })

      await expect(resize_to_blob(file)).rejects.toThrow(
        'File too large for browser to process (huge.jpg): out of memory'
      )
    })

    it('throws when the canvas has no 2d context', async () => {
      global.OffscreenCanvas = class {
        getContext() {
          return null
        }
      }
      const file = new File([''], 'nocontext.jpg', { type: 'image/jpeg' })

      await expect(resize_to_blob(file)).rejects.toThrow(
        'Failed to get 2d context'
      )
    })
  })

  describe('sort_cutouts_into_layers', () => {
    /**
     * @param {number} side
     * @param {number} [x]
     * @returns {SVGPathElement}
     */
    const square = (side, x = 0) => {
      const path = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'path'
      )
      path.setAttribute('d', `M${x} 0h${side}v${side}h-${side}z`)
      return path
    }

    it('measures a cell by its area', () => {
      expect(cutout_area(square(10))).toBe(100)
    })

    it('puts the largest cells in boulders and the smallest in sediment', () => {
      const cells = [40, 10, 30, 50, 20].map(side => square(side))
      const result = sort_cutouts_into_layers(
        { width: 100, height: 100, cutout: cells },
        '/user/posters/123'
      )
      const side = layer => cutout_area(result[layer].firstChild) ** 0.5
      expect(side('sediment')).toBe(10)
      expect(side('sand')).toBe(20)
      expect(side('gravel')).toBe(30)
      expect(side('rocks')).toBe(40)
      expect(side('boulders')).toBe(50)
    })

    it('gives each layer an even share of the area', () => {
      const cells = Array.from({ length: 50 }, (_, i) => square(i + 1, i))
      const layers = layer_by_size(cells)
      const total = (50 * 51 * 101) / 6
      for (const layer of Object.values(layers)) {
        const area = layer.reduce((sum, cell) => sum + cutout_area(cell), 0)
        expect(Math.abs(area - total / 5)).toBeLessThan(50 * 50)
      }
      expect(layers.boulders.length).toBeLessThan(layers.sediment.length)
    })

    it('lets one giant cell fill boulders alone', () => {
      const giant = square(1000)
      giant.setAttribute('d', `M0 0${'h1'.repeat(400)}v1000h-1000z`)
      const layers = layer_by_size([
        giant,
        ...Array.from({ length: 8 }, (_, i) => square(i + 1, i))
      ])
      expect(layers.boulders).toEqual([giant])
      expect(layers.sediment.length).toBeGreaterThan(0)
    })

    it('keeps one cutout as a single element and folds the deepest layer in', () => {
      const only = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'path'
      )

      const single = sort_cutouts_into_layers(
        { width: 10, height: 10, cutout: only },
        '/user/posters/123'
      )
      expect(Object.keys(single)).toEqual(['boulders'])
      expect(single.boulders.firstChild).toBe(only)

      const none = sort_cutouts_into_layers(
        { width: 10, height: 10 },
        '/user/posters/123'
      )
      expect(Object.keys(none)).toEqual([])
    })

    it('ignores cutout entries that are not elements', () => {
      const result = sort_cutouts_into_layers(
        { width: 10, height: 10, cutout: ['not-an-element'] },
        '/user/posters/123'
      )
      expect(Object.keys(result)).toEqual([])
    })
  })

  describe('save_poster', () => {
    /**
     * @param {string} inner
     * @returns {HTMLElement}
     */
    const mock_layer_element = inner => {
      const element = document.createElement('svg')
      element.setAttribute('itemid', '/user/posters/1234567890')
      element.innerHTML = inner
      return element
    }

    beforeEach(() => {
      vi.clearAllMocks()
      vi.spyOn(document, 'querySelector').mockReturnValue(
        mock_layer_element('<path d="M0 0" />')
      )
    })

    it('saves shadow and all cutout layers', async () => {
      const id = '/user/posters/1234567890'

      await save_poster(id)

      const file = await saved_file()
      expect(file).toMatch(/itemprop="sediment"/)
      expect(file).toMatch(/itemprop="sand"/)
      expect(mock_cutout_constructor).not.toHaveBeenCalled()
      expect(mock_shadow_constructor).not.toHaveBeenCalled()
    })

    it('does not save a cutout layer whose symbol is empty', async () => {
      vi.spyOn(document, 'querySelector').mockReturnValue(
        mock_layer_element('')
      )

      await save_poster('/user/posters/1234567890')

      expect(await saved_file()).not.toMatch(/itemprop="layers"/)
    })

    it('warns and stops when the poster element is missing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(document, 'querySelector').mockReturnValue(null)

      await save_poster('/user/posters/1234567890')

      expect(warn).toHaveBeenCalledWith(
        '[save_poster] Could not find element for /user/posters/1234567890'
      )
      expect(mock_poster_constructor).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('warns when no shadow element is found', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const poster = mock_layer_element('<path d="M0 0" />')
      vi.spyOn(document, 'querySelector').mockImplementation(selector =>
        String(selector).includes('/shadows/') ? null : poster
      )

      await save_poster('/user/posters/1234567890', poster)

      expect(warn).toHaveBeenCalledWith(
        '[save_poster] Could not find shadow element for /user/shadows/1234567890'
      )
      warn.mockRestore()
    })

    it('takes layered cutout symbols from the caller when the poster has none', async () => {
      const symbol = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'symbol'
      )
      symbol.innerHTML = '<path d="M0 0" />'
      const cutouts = /** @type {any} */ ({ sediment: symbol })
      const poster = mock_layer_element('<path d="M0 0" />')

      await save_poster('/user/posters/1234567890', poster, cutouts)

      expect(await saved_file()).toMatch(/itemprop="sediment"/)
    })
  })
})
