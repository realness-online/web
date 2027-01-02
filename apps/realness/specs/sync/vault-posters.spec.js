/**
 * b4: a blog diagram reaches the app from the vault, by name only.
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile as write_file } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, it } from 'node:test'
import { diagram_svg } from '#root/src/sync/vault-posters.js'

let dir = ''

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vault-posters-'))
  await mkdir(join(dir, 'Areas/Blog/posters'), { recursive: true })
  await write_file(join(dir, 'Areas/Blog/posters/p.svg'), '<svg id="p"/>')
  await write_file(join(dir, 'Areas/Blog/secret.md'), 'not a poster')
  await mkdir(join(dir, 'Areas/Blog/diagrams'), { recursive: true })
  await write_file(join(dir, 'Areas/Blog/diagrams/d.svg'), '<svg id="d"/>')
})

after(() => rm(dir, { recursive: true, force: true }))

it('reads a diagram by name, and only inside its folder', async () => {
  assert.equal(await diagram_svg(dir, 'd.svg'), '<svg id="d"/>')
  assert.equal(await diagram_svg(dir, '../secret.md'), null)
  assert.equal(await diagram_svg(dir, 'p.svg'), null)
})
