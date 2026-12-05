/**
 * s1: pi's own extension tools in chat. The build lists them with pi's loader
 * (scripts/lib/explorer-brief.js); each call runs pi's code on the person's
 * VM through `.pi/bin/harness/run-tool.js`.
 */
import brief from 'virtual:explorer-brief'

const RUN_TOOL = '.pi/bin/harness/run-tool.js'

/** Tools chat always sees: a search it must reach for is a search it skips. */
const ALWAYS = new Set(['remember'])

/**
 * @param {{ exec: Function }} shell the VM the chat's commands run on
 * @param {Array<{ extension: string, name: string, description: string, parameters: object }>} [declared]
 */
export const pi_tools = (shell, declared = brief.tools) =>
  declared.map(({ extension, name, description, parameters }) => ({
    name,
    description,
    parameters,
    deferred: !ALWAYS.has(name),
    async execute(params) {
      let text = ''
      const result = await shell.exec(
        ['node', RUN_TOOL, extension, name, JSON.stringify(params)],
        {
          onOutput: chunk => {
            text += chunk
          }
        },
        {}
      )
      if (!result.ok || result.value.exitCode !== 0)
        throw new Error(`${name} failed on the VM: ${text.trim()}`)
      return { output: [{ type: 'text', text }] }
    }
  }))
