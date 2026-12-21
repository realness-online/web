import { Type } from 'typebox'
import { decide_gate } from './decide.js'

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
export default function (pi) {
  pi.registerTool({
    name: 'approve_gate',
    label: 'Approve gate',
    description:
      'Approve a gate in a plan after the person says yes, or undo it. It marks the gate done in the ' +
      'graph and the node table and writes the Decisions line. It refuses while work before the gate is open.',
    promptSnippet: 'Approve a plan gate the person said yes to',
    promptGuidelines: [
      'When the person approves a gate, call approve_gate. Use approve_gate instead of editing the plan file to mark a gate done.'
    ],
    parameters: Type.Object({
      file: Type.String({
        description: 'The plan: Projects/<plan>/index.md in the vault, or orgs/+name/Projects/<plan>.md.'
      }),
      id: Type.String({ description: 'The gate id, as in G2.' }),
      undo: Type.Optional(Type.Boolean({ description: 'Set the gate back to pending.' }))
    }),
    async execute(_id, params) {
      return { content: [{ type: 'text', text: await decide_gate(params) }], details: {} }
    }
  })
}
