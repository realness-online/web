import { createServer as create_server } from 'node:http'
import { watch } from 'node:fs'
import { readFile as read_file } from 'node:fs/promises'
import { dirname, extname, join, normalize } from 'node:path'
import { HTTP } from '#root/lib/http.js'
import { app_sources } from './sources.js'
import { build_app, engine } from './view.js'

export const DEFAULT_PORT = 4321
const REBUILD_DELAY = 150

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8'
}

/**
 * Answer one request from a built site, keeping paths inside it.
 * @param {string} dist
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
const serve_file = async (dist, request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const path = normalize(decodeURIComponent(url.pathname))
  const file = join(dist, path)
  if (!file.startsWith(dist)) {
    response.writeHead(HTTP.FORBIDDEN).end('forbidden')
    return
  }
  const candidates = path.endsWith('/')
    ? [join(file, 'index.html')]
    : [file, `${file}.html`, join(file, 'index.html')]
  for (const candidate of candidates)
    try {
      // eslint-disable-next-line no-await-in-loop -- the first file that exists wins
      const body = await read_file(candidate)
      response.writeHead(HTTP.OK, {
        'content-type': types[extname(candidate)] ?? 'application/octet-stream',
        'cache-control': 'no-store'
      })
      response.end(body)
      return
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

  response.writeHead(HTTP.NOT_FOUND, {
    'content-type': 'text/plain; charset=utf-8'
  })
  response.end('not found')
}

/**
 * Build an app with drafts, serve its files, and rebuild when a source,
 * the app, or the renderer changes. Nothing leaves this machine.
 * @param {string} root Harness root.
 * @param {string} name App name.
 * @param {{port?: number, drafts?: boolean}} [options]
 */
export const serve_app = async (
  root,
  name,
  { port = DEFAULT_PORT, drafts = true } = {}
) => {
  const build = () =>
    build_app(root, name, { drafts, watch: true, loose: true })
  let built = await build()

  const server = create_server((request, response) => {
    serve_file(built.dist, request, response).catch(error => {
      response.writeHead(HTTP.INTERNAL_ERROR).end(String(error.message))
    })
  })
  /** @type {Promise<void>} */
  const listening = new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  await listening

  const renderer = await engine(root)
  const { sources } = await app_sources(join(root, 'apps', name))
  const watched = new Set([
    join(root, 'apps', name),
    join(renderer, 'static'),
    join(renderer, 'src'),
    ...sources.map(source => dirname(source.file))
  ])

  /** @type {NodeJS.Timeout | null} */
  let pending = null
  let running = false
  let dirty = false
  const rebuild = async () => {
    if (running) {
      dirty = true
      return
    }
    running = true
    try {
      built = await build()
      console.info(`rebuilt ${name}`)
    } catch (error) {
      console.error(error.message)
    } finally {
      running = false
      if (dirty) {
        dirty = false
        schedule()
      }
    }
  }
  const schedule = () => {
    if (pending) clearTimeout(pending)
    pending = setTimeout(rebuild, REBUILD_DELAY)
  }
  const watchers = []
  for (const directory of watched)
    watchers.push(watch(directory, { recursive: true }, schedule))

  return {
    url: `http://localhost:${port}/`,
    dist: built.dist,
    close: () => {
      if (pending) clearTimeout(pending)
      for (const watcher of watchers) watcher.close()
      server.close()
    }
  }
}
