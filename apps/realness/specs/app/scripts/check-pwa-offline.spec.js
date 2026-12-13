import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { main, offline_run } from '#root/scripts/check-pwa-offline.js'

const world = vi.hoisted(() => ({ now: 0, answer: () => true, sent: [] }))

vi.mock('#root/scripts/lib/headless.js', () => ({
  sleep: ms => {
    world.now += ms
    return Promise.resolve()
  },
  make_profile: () => '/profile',
  remove_profile: () => {},
  launch_browser: () => ({ kill: () => (world.killed = true) }),
  open_page: async () => ({
    evaluate: async expression => {
      if (expression.startsWith('window.')) return undefined
      return world.answer(expression)
    },
    send: async (method, params) => {
      world.sent.push([method, params])
    }
  }),
  serve_dist: async () => {
    const server = {
      listening: true,
      address: () => ({ port: 4100 }),
      closeAllConnections: () => {},
      close: done => {
        server.listening = false
        done?.()
      }
    }
    world.server = server
    return server
  }
}))

let dist_dir
let chrome_path

beforeEach(() => {
  dist_dir = mkdtempSync(path.join(tmpdir(), 'pwa-offline-'))
  chrome_path = path.join(dist_dir, 'chrome')
  writeFileSync(path.join(dist_dir, 'service.worker.js'), '')
  writeFileSync(chrome_path, '')
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  rmSync(dist_dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const runs = (online, control) =>
  vi.fn(async ({ without_worker }) => (without_worker ? control : online))

describe('check-pwa-offline', () => {
  it('passes when offline renders and the control fails', async () => {
    const run = runs([], ['reload offline did not render'])
    await main({ args: ['--dir', dist_dir], chrome_path, run })
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('fails when the page does not survive offline', async () => {
    const run = runs(['reload offline did not render'], ['x'])
    await expect(
      main({ args: ['--dir', dist_dir], chrome_path, run })
    ).rejects.toThrow('offline failed')
  })

  it('fails when the control passes without a worker', async () => {
    await expect(
      main({ args: ['--dir', dist_dir], chrome_path, run: runs([], []) })
    ).rejects.toThrow('check is blind')
  })

  it('needs a built worker and a browser', async () => {
    await expect(
      main({
        args: ['--dir', dist_dir],
        chrome_path: '/nope',
        run: runs([], ['x'])
      })
    ).rejects.toThrow('CHROME_PATH')
    rmSync(path.join(dist_dir, 'service.worker.js'))
    await expect(
      main({ args: ['--dir', dist_dir], chrome_path, run: runs([], ['x']) })
    ).rejects.toThrow('no built worker')
  })
})

describe('offline_run', () => {
  const options = without_worker => ({
    dist_dir: '/dist',
    chrome_path: '/chrome',
    route: '/about',
    ready: 'READY',
    without_worker
  })

  beforeEach(() => {
    Object.assign(world, { now: 0, sent: [], killed: false })
    vi.spyOn(Date, 'now').mockImplementation(() => world.now)
  })

  it('renders every route offline and closes the browser', async () => {
    world.answer = () => true
    expect(await offline_run(options(false))).toEqual([])
    expect(world.killed).toBe(true)
    expect(world.server.listening).toBe(false)
    expect(world.sent.map(([method]) => method)).not.toContain('Network.enable')
  })

  it('bypasses the worker for the control and names each failure', async () => {
    world.answer = () => world.server.listening
    const failures = await offline_run(options(true))
    expect(world.sent).toContainEqual([
      'Network.setBypassServiceWorker',
      { bypass: true }
    ])
    expect(failures).toEqual([
      'reload offline did not render',
      '/ offline did not render',
      '/about offline did not render'
    ])
  })

  it('stops when the site never renders online', async () => {
    world.answer = () => {
      throw new Error('no page')
    }
    await expect(offline_run(options(false))).rejects.toThrow(
      'never rendered online'
    )
    expect(world.killed).toBe(true)
  })

  it('stops when no worker takes control', async () => {
    world.answer = expression => !expression.includes('serviceWorker')
    await expect(offline_run(options(false))).rejects.toThrow(
      'no worker took control'
    )
    expect(world.server.listening).toBe(false)
  })

  it('stops when the route never renders online', async () => {
    world.answer = expression => !expression.includes('/about')
    await expect(offline_run(options(false))).rejects.toThrow(
      '/about never rendered online'
    )
  })
})
