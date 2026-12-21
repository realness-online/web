import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { approve_text, undo_text } from 'realness/dashboard/gates'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const OWN = /^(?:Archive\/)?Projects\/(?:[^/]+\/)*[^/]+\.md$/
const ORG = /^orgs\/\+[^/]+\/Projects\/(?:[^/]+\/)*[^/]+\.md$/

/**
 * The plan file on disk for a gate's `file`: `Projects/...` in the vault, or
 * `orgs/+name/Projects/...` beside it. Anything else is refused.
 * @param {string} file
 * @param {string} [root]
 */
export const plan_path = (file, root = ROOT) => {
  if (ORG.test(file)) return join(root, file)
  if (OWN.test(file)) return join(root, 'vault', file)
  throw new Error(`Not a plan file: ${file}`)
}

/**
 * Approve or undo one gate in its plan file, the way the dashboard does.
 * @param {{ file: string, id: string, undo?: boolean }} params
 * @param {string} [root]
 */
export const decide_gate = async ({ file, id, undo = false }, root = ROOT) => {
  const path = plan_path(file, root)
  const text = await readFile(path, 'utf8')
  await writeFile(path, undo ? undo_text(text, id) : approve_text(text, id))
  return undo ? `Gate ${id} in ${file} is pending again.` : `Gate ${id} in ${file} is approved.`
}
