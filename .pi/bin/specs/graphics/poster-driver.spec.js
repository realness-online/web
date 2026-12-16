import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  existsSync as exists_sync,
  writeFileSync as write_file_sync,
  mkdirSync as mkdir_sync,
  rmSync as rm_sync
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { base_url, chrome_path, data_url_of, frame_problem, sleep, trace } from '../../../bin/lib/poster-driver.js'

const harness = file_url_to_path(new URL('../../../../', import.meta.url))
const scratch = join(harness, 'artifacts', `poster-driver-test-${process.pid}`)

test.after(() => rm_sync(scratch, { recursive: true, force: true }))

test('a traced poster needs a png when asked, an svg, and a path', () => {
  assert.equal(frame_problem({ svg: '<svg><path d="M0 0"/></svg>' }), 'produced no poster png')
  assert.equal(frame_problem({ png: 'png', svg: '<svg><path d="M0 0"/></svg>' }), null)
  assert.equal(frame_problem({ png: 'png' }), 'produced no poster svg')
  assert.equal(frame_problem({ png: 'png', svg: '<svg></svg>' }), 'traced no paths')
  assert.equal(frame_problem({ svg: '<svg><path/></svg>' }, { want_png: false }), null)
  assert.equal(frame_problem(), 'produced no poster png')
})

test('an image file becomes a data url with its own mime type', () => {
  mkdir_sync(scratch, { recursive: true })
  const file = (name, bytes = 'hi') => {
    const path = join(scratch, name)
    write_file_sync(path, bytes)
    return path
  }
  const head = 'data:image/'
  const tail = `;base64,${Buffer.from('hi').toString('base64')}`
  assert.equal(data_url_of(file('a.png')), `${head}png${tail}`)
  assert.equal(data_url_of(file('b.jpg')), `${head}jpeg${tail}`)
  assert.equal(data_url_of(file('c.tif')), `${head}tiff${tail}`)
  assert.equal(data_url_of(file('d.svg')), `${head}svg+xml${tail}`)
  assert.equal(data_url_of(file('e.webp')), `${head}webp${tail}`)
  assert.equal(data_url_of(file('no-extension')), `${head}png${tail}`)
})

test('the driver URL and browser come from the environment where it is set', () => {
  assert.equal(base_url, process.env.REALNESS_URL || 'https://realness.online')
  if (process.env.CHROME_PATH)
    assert.equal(chrome_path, exists_sync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : chrome_path)
  else assert.equal(typeof chrome_path, 'string')
})

test('sleep waits, and waits zero at once', async () => {
  const started = Date.now()
  await sleep(0)
  assert.ok(Date.now() - started < 1000)
})

/** An evaluate that answers the given renders in turn, recording each expression. */
const renderer = (...answers) => {
  const seen = []
  const evaluate = async expression => {
    seen.push(expression)
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return answer
  }
  return { seen, evaluate }
}

const poster = (png = 'png-bytes') => JSON.stringify({ png, svg: '<svg><path d="M0 0"/></svg>' })

test('trace returns the first usable render', async () => {
  const { seen, evaluate } = renderer(poster())
  const messages = []
  const result = await trace(evaluate, 'data:image/png;base64,AA', {
    label: 'cover',
    status: message => messages.push(message)
  })
  assert.deepEqual(result, { png: 'png-bytes', svg: '<svg><path d="M0 0"/></svg>' })
  assert.match(seen[0], /^window\.poster_driver\.render\("data:image\/png;base64,AA"\)/)
  assert.deepEqual(messages, [])
})

test('trace asks for no png formats when the still is all that is wanted', async () => {
  const { seen, evaluate } = renderer(JSON.stringify({ svg: '<svg><path d="M0 0"/></svg>' }))
  const result = await trace(evaluate, 'data:image/png;base64,AA', { label: 'still', want_png: false })
  assert.equal(result.png, undefined)
  assert.match(seen[0], /, \{ formats: \[\] \}\)\.then/)
})

test('trace stamps the requested author and keeps no png', async () => {
  const { seen, evaluate } = renderer(JSON.stringify({ svg: '<svg><path d="M0 0"/></svg>' }))
  await trace(evaluate, 'data:image/png;base64,AA', {
    label: 'still',
    want_png: false,
    author: '/+16282281824'
  })
  assert.match(seen[0], /, \{ formats: \[\], author: "\/\+16282281824" \}\)\.then/)
})

test('an empty poster is traced again, and the failure is reported', async () => {
  const { evaluate } = renderer(
    JSON.stringify({ png: 'png', svg: '<svg></svg>' }),
    new SyntaxError('not json'),
    poster('good')
  )
  const messages = []
  const result = await trace(evaluate, 'data:image/png;base64,AA', {
    label: 'cover',
    status: message => messages.push(message)
  })
  assert.equal(result.png, 'good')
  assert.deepEqual(messages, ['cover attempt 1 failed: traced no paths', 'cover attempt 2 failed: not json'])
})

test('three failed traces throw rather than return a shell', async () => {
  const { seen, evaluate } = renderer(...Array(3).fill(new Error('driver died')))
  const messages = []
  await assert.rejects(
    trace(evaluate, 'data:image/png;base64,AA', { label: 'cover', status: message => messages.push(message) }),
    /^Error: cover failed after retries$/
  )
  assert.equal(seen.length, 3)
  assert.deepEqual(messages, [
    'cover attempt 1 failed: driver died',
    'cover attempt 2 failed: driver died',
    'cover attempt 3 failed: driver died'
  ])
})
