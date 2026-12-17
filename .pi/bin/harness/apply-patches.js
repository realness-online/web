#!/usr/bin/env node
import { spawnSync as spawn_sync } from 'node:child_process'
import { existsSync as exists_sync, readFileSync as read_file_sync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')

const patches = [
  {
    name: 'adapter patch',
    patch: '.pi/patches/pi-claude-oauth-adapter.patch',
    target: '.pi/agent/npm/node_modules/pi-claude-oauth-adapter/extensions/index.ts',
    anchor: 'outer.push(createAnthropicErrorEvent(anthropicModel, footerStatus.message));',
    fixed: 'if (footerStatus.severity === "error") {'
  },
  {
    name: 'usage patch',
    patch: '.pi/patches/pi-mono-usage.patch',
    target: '.pi/agent/npm/node_modules/pi-mono-usage/index.ts',
    anchor: '\t\tjoin(root, "sessions"),\n\t\t// Team-mode',
    fixed: 'const loadSessionCodec'
  }
]

const check_only = process.argv.includes('--check')
let failed = false

for (const item of patches) {
  const target = resolve(root, item.target)
  if (!exists_sync(target)) continue
  const source = read_file_sync(target, 'utf8')
  if (source.includes(item.fixed)) continue
  if (!source.includes(item.anchor)) {
    console.error(`${item.name} no longer fits: ${item.target} changed upstream`)
    failed = true
    continue
  }
  if (check_only) {
    console.error(`${item.name} not applied: run node .pi/bin/harness/apply-patches.js`)
    failed = true
    continue
  }
  const applied = spawn_sync('patch', ['-p1', '-N', '-d', root, '-i', item.patch], {
    stdio: 'inherit'
  })
  if (applied.status !== 0 || !read_file_sync(target, 'utf8').includes(item.fixed)) {
    console.error(`${item.name} did not take effect`)
    failed = true
    continue
  }
  console.log(`${item.name} applied`)
}

if (failed) process.exit(1)
