import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync as list, readFileSync as read, writeFileSync as write } from 'node:fs'
import { hostname } from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { gunzipSync as gunzip, gzipSync as gzip } from 'node:zlib'
import { drop_file, drop_text } from '../../sessions/signatures.js'

const page = [
  '<link rel="stylesheet" href="https://realness.online/style.css">',
  '<article itemscope itemtype="/sessions/message" itemid="/sessions/s1/m1"><div itemprop="message" itemscope><span itemprop="role">assistant</span><ol itemprop="content"><li><div itemscope><span itemprop="type">thinking</span><span itemprop="thinking">I should check.</span><span itemprop="thinkingSignature">c29tZS1zaWduYXR1cmU=</span></div></li><li><div itemscope><span itemprop="type">text</span><pre itemprop="text">Done.</pre></div></li></ol></div></article>',
  ''
].join('\n')

const fixture = () => {
  const folder = mkdtempSync(join(tmpdir(), 'signatures-'))
  const file = join(folder, 'one.html.gz')
  write(file, gzip(page))
  return { folder, file }
}

it('t1: a closed session loses its signatures, and every other byte stays', async () => {
  const { file } = fixture()
  assert.equal(await drop_file(file), 'dropped')
  const text = gunzip(read(file)).toString('utf8')
  assert.doesNotMatch(text, /thinkingSignature/)
  assert.equal(text, drop_text(page))
  assert.match(text, /<span itemprop="thinking">I should check\.<\/span>/)
  assert.equal(await drop_file(file), 'unchanged')
})

it('t1: an open session keeps its signatures', async () => {
  const { folder, file } = fixture()
  write(join(folder, `one.html.gz.writer-${process.pid}`), JSON.stringify({ pid: process.pid, host: hostname() }))
  await assert.rejects(drop_file(file), /live writer/)
  assert.equal(read(file).toString('base64'), gzip(page).toString('base64'))
})

it('t1: dropping leaves no backup copy behind', async () => {
  const { folder, file } = fixture()
  await drop_file(file)
  assert.deepEqual(list(folder), ['one.html.gz'])
})
