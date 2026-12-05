/**
 * 1 read. Renders a poster SVG to a PNG in a browser.
 *   node render.js poster.svg chrome.png [scale]
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [poster, out, scale = '1'] = process.argv.slice(2)
const svg = readFileSync(poster, 'utf8')
const [, , width, height] = svg
  .match(/viewBox="([^"]*)"/)[1]
  .split(/\s+/)
  .map(Number)
const browser = (...args) => execFileSync('agent-browser', ['--session', 'render', ...args]).toString()

browser('set', 'viewport', String(width * Number(scale)), String(height * Number(scale)))
browser('open', pathToFileURL(resolve(poster)).href)
execFileSync('sleep', ['2'])
browser('screenshot', resolve(out))
browser('close')

const layers = {}
for (const [, id, body] of svg.matchAll(/<symbol id="(\w+)"[^>]*>([\s\S]*?)<\/symbol>/g))
  layers[id] = (body.match(/<path/g) ?? []).length
console.log(JSON.stringify({ width, height, layers }))
