import assert from 'node:assert/strict'
import { it } from 'node:test'
import {
  choose,
  next_version,
  release_plan,
  touches
} from '../../tools/control/scripts/ship.js'

it('a release steps the last number', () => {
  assert.equal(next_version('3.0.3'), '3.0.4')
  assert.equal(next_version('3.0.2-a'), '3.0.3')
})

it('an alpha steps one letter', () => {
  assert.equal(next_version('3.0.0-i', { alpha: true }), '3.0.0-j')
  assert.equal(next_version('3.0.0', { alpha: true }), '3.0.0-a')
})

it('a finished line and a broken version are refused', () => {
  assert.throws(
    () => next_version('3.0.0-z', { alpha: true }),
    /end of its line/
  )
  assert.throws(() => next_version('three'), /cannot read version/)
})

it('a path inside a folder is a touch; a sibling is not', () => {
  assert.equal(touches(['src/proxy/rows.js'], ['src/proxy']), true)
  assert.equal(touches(['src/proxy'], ['src/proxy']), true)
  assert.equal(touches(['src/proxyx/rows.js'], ['src/proxy']), false)
  assert.equal(touches(['src/gate/wake.js'], ['src/proxy']), false)
})

it('proxy source reaches the proxy, the gate, and the halo', () => {
  assert.deepEqual(choose(['src/proxy/rows.js']), [
    'frontend',
    'proxy',
    'gate',
    'halo'
  ])
})

it('shared source reaches every service that includes it', () => {
  assert.deepEqual(choose(['src/can/pass.js']), [
    'frontend',
    'proxy',
    'gate',
    'sync',
    'halo'
  ])
})

it('halo source needs the halo and nothing else', () => {
  assert.deepEqual(choose(['src/halo/server.js']), ['frontend', 'halo'])
  assert.deepEqual(choose(['server/halo/guest/realness-agent.js']), [
    'frontend',
    'halo'
  ])
})

it('a functions change deploys functions', () => {
  assert.deepEqual(choose(['functions/src/index.js']), [
    'frontend',
    'functions'
  ])
})

it('a frontend-only change deploys the frontend', () => {
  assert.deepEqual(choose(['frontend/CHANGELOG.md']), ['frontend'])
})

it('a release with no changes still deploys the frontend', () => {
  assert.deepEqual(choose(['']), ['frontend'])
})

it('the release uploads the build the deploy shipped', () => {
  assert.deepEqual(release_plan(['frontend']), [
    'version',
    'deploy:frontend',
    'release',
    'verify'
  ])
  assert.deepEqual(release_plan(['frontend', 'proxy']), [
    'version',
    'deploy:frontend',
    'deploy:proxy',
    'release',
    'verify',
    'verify:services'
  ])
  assert.equal(
    release_plan(['frontend']).includes('build'),
    false,
    'no build before the deploy: it would not be the deployed build'
  )
})

it('services are verified after they deploy; a resume skips the version', () => {
  assert.deepEqual(release_plan(['sync']), [
    'version',
    'deploy:sync',
    'release',
    'verify:services'
  ])
  assert.deepEqual(release_plan(['frontend', 'halo'], { resume: true }), [
    'deploy:frontend',
    'deploy:halo',
    'release',
    'verify'
  ])
})
