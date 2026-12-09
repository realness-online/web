#!/usr/bin/env node
/**
 * Suggests `related:` links between plans that name the same files, use the
 * same backticked names, or record the same decision. Writes nothing; the
 * person accepts or rejects each pair.
 *
 *     node .pi/bin/plans/suggest-links.js [count]
 */
import { dirname, join } from 'node:path'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { DB_PATH, openIndex as open_index } from '../../extensions/memory/index-db.js'
import { suggest_links } from '../../extensions/memory/graph.js'

const ROOT = join(dirname(file_url_to_path(import.meta.url)), '../../..')

const db = open_index(DB_PATH)
const pairs = suggest_links(db, ROOT)
db.close()
for (const pair of pairs.slice(0, Number(process.argv[2] ?? 15))) {
  console.log(`${pair.score}\t${pair.a} <-> ${pair.b}\n\t${pair.because.join('; ')}`)
  for (const turn of pair.shared) console.log(`\t  ${turn.ts.slice(0, 10)}  ${turn.text}`)
}
