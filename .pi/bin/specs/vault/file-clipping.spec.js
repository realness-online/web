import { it } from 'node:test'
import assert from 'node:assert/strict'
import { execFile as exec_file } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer as create_server } from 'node:http'
import { access, mkdir, mkdtemp, readFile as read_file, rm, writeFile as write_file } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'

const root = file_url_to_path(new URL('../../../..', import.meta.url))
const script = join(root, '.pi/skills/vault/scripts/file-clipping.js')
const run = promisify(exec_file)

it('v5: a clipping gains Jev tags and kind, then moves to its folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-clipping-'))
  const vault = join(dir, 'vault')
  const clipping = join(vault, 'Clippings', 'Bend.md')
  const seen = []
  const server = create_server((request, response) => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => {
      seen.push({ url: request.url, body: JSON.parse(body) })
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          answers: {
            folder: { type: 'choice', choice: 'AI/News', confidence: 0.92 },
            kind: { type: 'choice', choice: 'article', confidence: 0.96 },
            tag: { type: 'choice', choice: 'AI', confidence: 0.94 }
          }
        })
      )
    })
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  try {
    await mkdir(join(vault, 'Clippings'), { recursive: true })
    await mkdir(join(vault, 'Resources', 'AI', 'News'), { recursive: true })
    await mkdir(join(vault, 'Resources', 'Art'), { recursive: true })
    await write_file(join(vault, 'Resources', 'AI', 'News', ':feed.md'), '# News\n')
    await write_file(join(vault, 'Resources', 'Art', ':feed.md'), '# Art\n')
    await write_file(
      clipping,
      `---
itemid: "/+16282281824/sources/1797352417375"
created: 2026-12-15T10:00:00-08:00
title: "Bend: a parallel language"
source: "https://example.com/bend"
tags:
  - "clippings"
---
\`\`\`cardlink
url: https://example.com/bend
title: "Bend: a parallel language"
description: "A language for parallel computing."
favicon: https://example.com/favicon.ico
\`\`\`
`
    )
    const { stdout } = await run(process.execPath, [script, clipping, '--vault', vault], {
      env: {
        ...process.env,
        JEV_URL: `http://127.0.0.1:${port}/systemone`,
        OPENROUTER_API_KEY: 'test-key'
      }
    })
    const result = JSON.parse(stdout)
    assert.equal(result.path, 'Resources/AI/News/Bend.md')
    assert.equal(result.moved, true)
    await assert.rejects(access(clipping))
    const filed = await read_file(join(vault, 'Resources', 'AI', 'News', 'Bend.md'), 'utf8')
    assert.match(filed, /itemid: "\/\+16282281824\/sources\/1797352417375"/)
    assert.match(filed, /^kind: article$/m)
    assert.match(filed, /^  - "clippings"$/m)
    assert.match(filed, /^  - "AI"$/m)
    assert.match(filed, /url: https:\/\/example\.com\/bend/)
    assert.equal(seen.length, 1)
    assert.equal(seen[0].url, '/systemone')
    assert.equal(seen[0].body.model, '~typesafe/jev-latest')
    assert.equal(seen[0].body.state.title, 'Bend: a parallel language')
    assert.match(seen[0].body.state.text, /A language for parallel computing/)
    assert.doesNotMatch(seen[0].body.state.text, /favicon:/)
    assert.deepEqual(Object.keys(seen[0].body.questions).sort(), ['folder', 'kind', 'tag'])
    assert.ok(seen[0].body.questions.folder.criteria['AI/News'])
    assert.equal(seen[0].body.questions.tag.criteria.AI !== undefined, true)
  } finally {
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
