import { it } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { session_rows } from '#root/src/sync/session-store.js'

const session = (stamp, text) =>
  `<article itemscope itemtype="/sessions/message"><span itemprop="timestamp">${stamp}</span><span itemprop="role">user</span><pre itemprop="text">${text}</pre></article>`

it('bounds concurrent session reads on a cold vault', async () => {
  const owner = '+15555550122'
  const prefix = `people/${owner}/vault/Sessions/`
  const listed = {}
  for (let at = 0; at < 20; at++) {
    const name = `2026-12-20T12-00-${String(at).padStart(2, '0')}Z_s${at}.html.gz`
    listed[name] = { version: `v-${at}`, size: 100, updated: '' }
  }
  const files = new Map(
    Object.keys(listed).map((name, at) => [
      `${prefix}${name}`,
      gzipSync(session('2026-12-20T12:00:00.000Z', `Projects/plan-${at}.md`))
    ])
  )
  let active = 0
  let most = 0
  const puts = []
  const storage = {
    async walk_meta(folder) {
      return folder === prefix ? listed : {}
    },
    async get(key) {
      if (!key.startsWith(prefix)) return null
      active += 1
      most = Math.max(most, active)
      await new Promise(done => setTimeout(done, 2))
      active -= 1
      return {
        body: files.get(key),
        version: listed[key.slice(prefix.length)].version
      }
    },
    async put(key, body) {
      puts.push({ key, body })
      return 'version'
    }
  }
  const rows = await session_rows({ storage, owner })
  assert.equal(rows.size, 20)
  assert.equal(most <= 2, true)
  assert.equal(puts.length > 0, true)
})
