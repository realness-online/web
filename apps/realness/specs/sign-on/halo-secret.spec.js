import assert from 'node:assert/strict'
import { it } from 'node:test'
import { mkdtemp, rm, writeFile as write_file } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { halo_pass_secret } from '../../src/sign-on/node/halo-secret.js'

it('the halo secret is read only under its halo name', () => {
  assert.equal(halo_pass_secret({ HALO_PASS_SECRET: 'current' }), 'current')
  assert.equal(halo_pass_secret({ HOST_PASS_SECRET: 'old' }), undefined)
  assert.equal(halo_pass_secret({}), undefined)
})

it('a dev sync without the env reads the local secret file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'halo-secret-'))
  const file = join(dir, 'halo-pass-secret')
  await write_file(file, 'local\n')
  try {
    assert.equal(halo_pass_secret({}, { dev: true, file }), 'local')
    assert.equal(halo_pass_secret({}, { dev: false, file }), undefined)
    assert.equal(
      halo_pass_secret({ HALO_PASS_SECRET: 'env' }, { dev: true, file }),
      'env'
    )
    assert.equal(
      halo_pass_secret({}, { dev: true, file: join(dir, 'none') }),
      undefined
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
