/**
 * Voice: pick the language standard the agent writes to, like picking a
 * model. The choice for all sessions lives in vault/Voice.html; a session
 * can override it.
 */
/** @typedef {import("@earendil-works/pi-coding-agent").ExtensionAPI} ExtensionAPI */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { product_import } from '../../bin/lib/product.js'

const { DEFAULT_VOICE, VOICES, VOICE_PAGE, read_voice, voice_page, with_voice } = await product_import('voice')

export { VOICES, read_voice, voice_page, with_voice }

const root = resolve(import.meta.dirname, '../../..')
const KEY = 'voice'

/** @param {ExtensionAPI} pi */
export default function (pi, { page = join(root, VOICE_PAGE) } = {}) {
  /** @type {string | undefined} */
  let here

  const saved = () => (existsSync(page) ? read_voice(readFileSync(page, 'utf8')) : DEFAULT_VOICE)
  const current = () => here ?? saved()
  const show = ctx => ctx.ui.setStatus(KEY, `voice: ${current()}${here ? ' (session)' : ''}`)

  pi.on('session_start', (_event, ctx) => {
    here = undefined
    for (const entry of ctx.sessionManager.getEntries())
      if (entry.type === 'custom' && entry.customType === KEY) here = entry.data?.voice ?? undefined
    show(ctx)
  })

  pi.on('before_agent_start', event => {
    const options = event.systemPromptOptions
    options.appendSystemPrompt = with_voice(options.appendSystemPrompt ?? '', current())
  })

  pi.registerCommand(KEY, {
    description: 'Pick the writing standard: plain, ste-80, or off. Add "session" for this session only.',
    getArgumentCompletions: prefix => {
      const items = Object.keys(VOICES)
        .map(value => ({ value, label: value }))
        .filter(item => item.value.startsWith(prefix))
      return items.length ? items : null
    },
    handler: async (args, ctx) => {
      let [voice, scope] = args.trim().split(/\s+/)
      if (!voice) voice = await ctx.ui.select('Voice', Object.keys(VOICES))
      if (!voice) return
      if (!(voice in VOICES)) {
        ctx.ui.notify(`No voice named ${voice}. Pick plain, ste-80, or off.`, 'error')
        return
      }
      if (scope === 'session') {
        here = voice
        pi.appendEntry(KEY, { voice })
      } else {
        if (here) pi.appendEntry(KEY, { voice: null })
        here = undefined
        writeFileSync(page, voice_page(voice))
      }
      show(ctx)
      ctx.ui.notify(`Voice: ${voice}${scope === 'session' ? ', this session' : ', all sessions'}`, 'info')
    }
  })
}
