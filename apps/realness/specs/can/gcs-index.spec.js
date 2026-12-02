import assert from 'node:assert/strict'
import { afterEach, it } from 'node:test'
import { create_gcs } from '#root/src/can/gcs.js'
import { piece_of } from '#root/src/can/hash-index.js'
import { entries_of } from '#root/src/can/index-page.js'
import { version_of } from '#root/src/files/version.js'

const real_fetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real_fetch
})

/**
 * A bucket in memory, with GCS's generation guard: a write lands only on the
 * generation it read, and anything else answers 412.
 */
/** The object a multipart upload names, and the bytes it carries. */
const uploaded = ({ headers, body }) => {
  const boundary = String(headers['content-type']).split('boundary=')[1]
  const text = Buffer.from(body).toString('latin1')
  const [, json_part, bytes_part] = text.split(`--${boundary}`)
  const bytes = bytes_part.split('\r\n\r\n').slice(1).join('\r\n\r\n')
  return {
    name: JSON.parse(json_part.split('\r\n\r\n')[1]).name,
    body: bytes.slice(0, -2)
  }
}

const fake_bucket = () => {
  const objects = new Map()
  globalThis.fetch = async (url, init = {}) => {
    const at = new URL(String(url))
    const sending =
      String(at.searchParams.get('uploadType')) === 'multipart'
        ? uploaded(init)
        : null
    const name = decodeURIComponent(
      sending?.name ??
        at.searchParams.get('name') ??
        (at.pathname.includes('/o/') ? at.pathname.split('/o/').at(-1) : '')
    )
    const method = init.method ?? 'GET'
    const held = objects.get(name)
    if (method === 'DELETE') {
      const match = at.searchParams.get('ifGenerationMatch')
      if (match !== null && String(held?.gen) !== match)
        return new Response('{}', { status: 412 })
      if (!held) return new Response('{}', { status: 404 })
      objects.delete(name)
      return new Response(null, { status: 204 })
    }
    if (method === 'POST') {
      const match = at.searchParams.get('ifGenerationMatch')
      if (match === '0' && held) return new Response('{}', { status: 412 })
      if (match !== '0' && match !== null && String(held?.gen) !== match)
        return new Response('{}', { status: 412 })
      objects.set(name, {
        body: sending ? sending.body : String(init.body),
        gen: (held?.gen ?? 0) + 1
      })
      return new Response(JSON.stringify({ generation: '1' }), { status: 200 })
    }
    if (!held) return new Response('{}', { status: 404 })
    if (!at.searchParams.get('alt'))
      return new Response(
        JSON.stringify({
          generation: String(held.gen),
          metageneration: '1',
          ...(held.encoding && { contentEncoding: held.encoding }),
          ...(held.meta && { metadata: held.meta })
        }),
        { status: 200 }
      )
    return new Response(held.body, {
      status: 200,
      headers: { 'x-goog-generation': String(held.gen) }
    })
  }
  return objects
}

it('a piece written before pages is replaced, not matched forever', async () => {
  const objects = fake_bucket()
  const store = create_gcs({ bucket: 'b', token: async () => 't', prefix: '' })
  const path = 'people/+1/vault/b.html'
  const version = await version_of('<p>y</p>')
  const piece = piece_of('people/+1/', version)
  const legacy = `.index/${piece.replace(/\.html$/, '.json')}`
  objects.set(legacy, {
    body: JSON.stringify({ [version]: ['people/+1/vault/old.html'] }),
    gen: 3
  })
  await store.put(path, '<p>y</p>')
  assert.equal(objects.has(legacy), false, 'the old piece is gone')
  const page = entries_of(objects.get(`.index/${piece}`).body)
  assert.deepEqual(
    page[version].toSorted(),
    [path, 'people/+1/vault/old.html'].toSorted()
  )
})

it('files that share one index piece all land, none keeps moving', async () => {
  const objects = fake_bucket()
  const store = create_gcs({ bucket: 'b', token: async () => 't', prefix: '' })
  const paths = Array.from(
    { length: 40 },
    (_, n) => `people/+1/vault/${'same'.repeat(4)}-${n}.html`
  )
  await Promise.all(paths.map(path => store.put(path, '<p>x</p>')))
  const pages = [...objects]
    .filter(([name]) => name.startsWith('.index/'))
    .map(([, held]) => entries_of(held.body))
  const indexed = pages.flatMap(entries => Object.values(entries).flat())
  assert.deepEqual(indexed.toSorted(), paths.toSorted())
})
