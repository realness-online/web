import assert from 'node:assert/strict'
import { it } from 'node:test'
import {
  DEVTOOLS_PORT,
  devtools_at,
  render_page
} from '../../src/halo/render.js'

it('a leased Chrome keeps its own port', () => {
  assert.equal(devtools_at('127.0.0.1:9223'), '127.0.0.1:9223')
})

it('a bare host uses the default DevTools port', () => {
  assert.equal(devtools_at('10.0.0.5'), `10.0.0.5:${DEVTOOLS_PORT}`)
})

/**
 * A fake Chrome: DevTools answers each command, fires load and the document
 * response after navigate, and reports `text` characters of body text.
 */
const fake_chrome = (t, { text = 2000, status = 200 } = {}) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ webSocketDebuggerUrl: 'ws://chrome.test/devtools' })
  )
  const sent = []
  class FakeSocket {
    constructor() {
      setTimeout(() => this.onopen())
    }
    send(raw) {
      const { id, method, params, sessionId } = JSON.parse(raw)
      sent.push(method)
      const reply = result =>
        setTimeout(() =>
          this.onmessage({ data: JSON.stringify({ id, result }) })
        )
      const event = (name, event_params = {}) =>
        setTimeout(() =>
          this.onmessage({
            data: JSON.stringify({
              method: name,
              sessionId,
              params: event_params
            })
          })
        )
      if (method === 'Target.createTarget') return reply({ targetId: 't1' })
      if (method === 'Target.attachToTarget') return reply({ sessionId: 's1' })
      if (method === 'Page.navigate') {
        event('Network.responseReceived', {
          type: 'Document',
          response: { status }
        })
        event('Runtime.exceptionThrown', {
          exceptionDetails: { exception: { description: 'Boom\nstack' } }
        })
        event('Log.entryAdded', { entry: { level: 'error', text: 'bad' } })
        event('Page.loadEventFired')
        return reply({})
      }
      if (method === 'Runtime.evaluate') {
        if (params.expression.includes('outerHTML'))
          return reply({ result: { value: '<html>page</html>' } })
        if (params.expression.startsWith('JSON'))
          return reply({
            result: { value: JSON.stringify({ body: true, text }) }
          })
        return reply({ result: { value: text } })
      }
      return reply({})
    }
    close() {}
  }
  t.mock.property(globalThis, 'WebSocket', FakeSocket)
  return sent
}

it('a page renders: its status and HTML come back', async t => {
  const sent = fake_chrome(t)
  const page = await render_page('127.0.0.1', 'https://a.test/')
  assert.deepEqual(page, { status: 200, html: '<html>page</html>' })
  assert.ok(sent.includes('Page.navigate'))
})

it('waiting for content stops once the body has text', async t => {
  fake_chrome(t, { status: 404 })
  const page = await render_page('127.0.0.1', 'https://a.test/', {
    wait: 'content'
  })
  assert.equal(page.status, 404)
})

it('a short page still returns, after the settle window', async t => {
  fake_chrome(t, { text: 3 })
  const page = await render_page('127.0.0.1', 'https://a.test/', {
    wait: 'content',
    settle_ms: 300
  })
  assert.equal(page.html, '<html>page</html>')
})
