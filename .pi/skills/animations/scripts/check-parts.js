/**
 * d1 split. Checks split.svg: the drawing is at least two named parts, each holding its own strokes.
 *   node check-parts.js split.svg
 */
import { readFileSync } from 'node:fs'

const count = (text, pattern) => (text.match(pattern) ?? []).length

/**
 * @param {string} svg
 * @returns {{ id: string, name: string, members: string[], strokes: number }[]}
 */
export const read_parts = svg => {
  const parts = []
  for (const match of svg.matchAll(/<g [^>]*itemprop="subject"[^>]*>([\s\S]*?)<\/g>/g)) {
    const body = match[1]
    const id = /itemid="([^"]*)"/.exec(match[0])?.[1] ?? ''
    const name = /<desc itemprop="name">([^<]*)<\/desc>/.exec(body)?.[1] ?? ''
    const listed = /<desc itemprop="members">([\s\S]*?)<\/desc>/.exec(body)?.[1] ?? ''
    const members = listed.split(/\s+/).filter(Boolean)
    parts.push({ id, name, members, strokes: count(body, /<path\b/g) })
  }
  return parts
}

/**
 * @param {string} svg
 * @returns {{ parts: number, strokes: number, failures: string[] }}
 */
export const check = svg => {
  const parts = read_parts(svg)
  const body = svg.replace(/<defs>[\s\S]*?<\/defs>/g, '').replace(/<symbol[\s\S]*?<\/symbol>/g, '')
  const in_parts = parts.reduce((sum, part) => sum + part.strokes, 0)
  const strokes = count(body, /<path\b/g)
  const failures = []

  if (parts.length < 2) failures.push(`the drawing has ${parts.length} part, and needs at least two`)
  for (const part of parts) {
    if (!part.name) failures.push(`${part.id || 'a part'} has no name`)
    if (!part.members.length) failures.push(`${part.name || part.id} lists no strokes`)
    if (!part.strokes) failures.push(`${part.name || part.id} holds no paths of its own`)
  }
  const keys = parts.flatMap(part => part.members)
  if (new Set(keys).size !== keys.length) failures.push('a stroke sits in two parts')
  if (strokes > in_parts) failures.push(`${strokes - in_parts} strokes sit outside every part`)

  return { parts: parts.length, strokes, failures }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { parts, strokes, failures } = check(readFileSync(process.argv[2], 'utf8'))
  console.log(JSON.stringify({ parts, strokes, failures }))
  process.exit(failures.length ? 1 : 0)
}
