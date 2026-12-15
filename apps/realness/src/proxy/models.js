import { HTTP } from '#root/lib/http.js'
import { gce_start, make_waker, tcp_probe } from '#root/src/gate/wake.js'
import { bearer_identity } from './server.js'

/**
 * Wake the GPU machine the way the gate wakes the halo. One proxy instance
 * shares one wake, so no intent is kept between instances.
 * @param {{ project: string, zone: string, name: string, host: string,
 *   port: number, token: () => Promise<string | null> }} options
 */
export const gpu_waker = ({ project, zone, name, host, port, token }) =>
  make_waker({
    probe: () => tcp_probe({ host, api_port: port }),
    start: gce_start({
      project,
      zone,
      name,
      token: async () => String(await token())
    }),
    read_intent: () => Promise.resolve(null),
    write_intent: () => Promise.resolve()
  })

/**
 * `/models/<route>`: a signed-in caller on `allowed` reaches the model router
 * at `base`, waking its machine first if it sleeps.
 * @param {{ identify_phone: Function, secret?: string, allowed: string[],
 *   base: string, wake: () => Promise<void>, fetcher?: typeof fetch,
 *   warn?: (message: string) => void }} options
 */
export const models_handler = ({
  identify_phone,
  secret,
  allowed,
  base,
  wake,
  fetcher = fetch,
  warn = console.error
}) => {
  const who_is = bearer_identity({ identify_phone, secret })
  return async (request, response) => {
    const who = await who_is(request)
    if (!who) return response.writeHead(HTTP.UNAUTHORIZED).end()
    if (!allowed.includes(who.phone))
      return response.writeHead(HTTP.FORBIDDEN).end()
    const asked = new URL(request.url ?? '/', 'http://proxy')
    const path = asked.pathname.replace(/^\/models/, '') + asked.search
    try {
      await wake()
    } catch (error) {
      warn(`models: ${error.message}`)
      return response.writeHead(HTTP.GATEWAY_TIMEOUT).end()
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const upstream = await fetcher(`${base}${path}`, {
      method: request.method,
      headers: {
        'content-type':
          request.headers['content-type'] ?? 'application/octet-stream'
      },
      body: ['GET', 'HEAD'].includes(request.method ?? 'GET')
        ? undefined
        : Buffer.concat(chunks)
    })
    response.writeHead(upstream.status, {
      'content-type':
        upstream.headers.get('content-type') ?? 'application/octet-stream'
    })
    response.end(Buffer.from(await upstream.arrayBuffer()))
  }
}
