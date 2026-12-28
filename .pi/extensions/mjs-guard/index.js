const made =
  /(?:^|[;&|(\n]\s*)(?:cat|echo|printf|tee|touch|mv|cp)\b[^;&|\n]*?(?:>>?|\btee\s+(?:-a\s+)?|\s)\s*["']?([^\s"';&|)]+\.mjs)\b|>>?\s*["']?([^\s"';&|)]+\.mjs)\b/g
const reason = path =>
  `Blocked by mjs guard: ${path} uses .mjs. Realness writes scripts as .js (AGENTS.md). Rename it to .js and run it with node. Say .mjs in your message when the file must stay .mjs.`

/** The .mjs file a write or edit names, or null. @param {string} path */
export const mjs_write = path => (/\.mjs$/.test(path ?? '') ? path : null)

/** The .mjs file a command would create, or null. @param {string} command */
export const mjs_made = command => {
  for (const m of (command ?? '').matchAll(made)) {
    const path = m[1] ?? m[2]
    const rest = command.slice(m.index + m[0].length)
    const moved = m[1] && /\b(?:mv|cp)\b/.test(m[0]) && !/^["']?\s*(?:$|[;&|)\n])/.test(rest)
    if (path && !moved) return path
  }
  return null
}

/** @param {{ on: (event: string, handler: (event: any, ctx: any) => any) => void }} pi */
export default function (pi) {
  let allowed = false
  pi.on('input', event => {
    if (event.source !== 'extension') allowed = /\.mjs\b/.test(event.text ?? '')
  })
  pi.on('tool_call', event => {
    if (allowed) return undefined
    const input = event.input ?? {}
    const path =
      event.toolName === 'write' || event.toolName === 'edit'
        ? mjs_write(input.path)
        : event.toolName === 'bash'
          ? mjs_made(input.command)
          : null
    return path ? { block: true, reason: reason(path) } : undefined
  })
}
