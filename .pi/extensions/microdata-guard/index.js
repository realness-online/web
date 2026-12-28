import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'

const config =
  /^(package(-lock)?|tsconfig.*|jsconfig|settings|models|app|manifest|launch|extensions|keybindings|auth|components|site|mcp|config|vmconfig|pi-autoresearch|req|request|body|payload|deno|vercel|firebase|biome|renovate|composer|bower|\.[\w-]+rc|[\w.-]+\.config)\.json$/
const data_file = /\.jsonl?$/
const test_file = /\.(test|spec)\.[cm]?[jt]s$|(^|\/)(specs|tests?)\//

/** True for test files, where JSON fixtures are fine. @param {string} path */
export const is_test = path => test_file.test(path ?? '')
const tool_owned = /(^|\/)(\.auto|sessions)\/|session[\w-]*\.jsonl$/
const redirect =
  /(?:^|[;&|(\n]\s*)(?:echo|printf|cat)\b[^;&|\n]*?(?:>>?|\btee\s+(?:-a\s+)?)\s*["'"]?([^\s"';&|)]+\.jsonl?)\b/g
const save_call =
  /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|write_file_sync|append_file_sync|writeFileDurable|createWriteStream|create_write_stream)\(\s*([^,)]*)/g
const named = /(?:const|let|var)\s+(\w+)\s*=[^\n;]*?["'\`]([^"'\`\s]+\.jsonl?)["'\`]/g

/** JSON files that a save call in the code writes, by literal path or through a variable. @param {string} code */
const saved_json = code => {
  const vars = Object.fromEntries([...code.matchAll(named)].map(([, name, path]) => [name, path]))
  return [...code.matchAll(save_call)]
    .map(([, arg]) => arg.match(/["'\`]([^"'\`\s]+\.jsonl?)["'\`]/)?.[1] ?? vars[arg.trim()])
    .filter(Boolean)
    .map(path => ['', path])
}
const reason = path =>
  `Blocked by microdata guard: ${path} would store data as JSON. Realness keeps machine state as HTML with Schema.org microdata, one item per <article>. Write it with item_html and read it with read_items (apps/realness/lib/items.js). Config files like package.json stay JSON. If a tool needs this file as JSON settings, name the tool and ask the person; a next message from them that says json lets it through.`

/** The new JSON data file a path names, or null for config and files that exist. @param {string} path @param {string} cwd */
export const new_data_file = (path, cwd) => {
  if (!data_file.test(path) || config.test(basename(path)) || tool_owned.test(path)) return null
  return existsSync(resolve(cwd, path)) ? null : path
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const handed_on = (after, name) => new RegExp(`(@|<\\s*|--?[\\w-]+[= ]|\\bset\\s+)["']?\\S*${escape(name)}`).test(after)

/** The JSON data file a command or code would create, or null. @param {string} text @param {string} cwd */
export const json_written = (text, cwd) => {
  for (const [match, path] of [...text.matchAll(redirect), ...saved_json(text)]) {
    const after = text.slice(text.indexOf(match) + match.length)
    if (new_data_file(path, cwd) && !handed_on(after, basename(path))) return path
  }
  return null
}

const stores =
  /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|write_file_sync|append_file_sync|writeFileDurable|storage\.put)\(/

/** A line of code that saves data as JSON under any file name, or null. @param {string} code */
export const json_stored = code =>
  code
    .split('\n')
    .find(
      line =>
        /JSON\.stringify/.test(line) &&
        stores.test(line) &&
        !/console\./.test(line) &&
        !config.test(basename(line.match(/["'\`]([^"'\`]+\.json)["'\`]/)?.[1] ?? 'x'))
    ) ?? null

/** @param {{ on: (event: string, handler: (event: any, ctx: any) => any) => void }} pi */
export default function (pi) {
  let allowed = false
  pi.on('input', event => {
    if (event.source !== 'extension') allowed = /\bjson\b/i.test(event.text ?? '')
  })
  pi.on('tool_call', (event, ctx) => {
    if (allowed) return undefined
    const input = event.input ?? {}
    const cwd = ctx?.cwd ?? process.cwd()
    if (is_test(input.path)) return undefined
    const found =
      event.toolName === 'bash'
        ? json_written(input.command ?? '', cwd)
        : event.toolName === 'write'
          ? (new_data_file(input.path ?? '', cwd) ??
            json_written(input.content ?? '', cwd) ??
            (json_stored(input.content ?? '') && input.path))
          : event.toolName === 'edit'
            ? (json_written((input.edits ?? []).map(edit => edit.newText).join('\n'), cwd) ??
              (json_stored((input.edits ?? []).map(edit => edit.newText).join('\n')) && input.path))
            : null
    return found ? { block: true, reason: reason(found) } : undefined
  })
}
