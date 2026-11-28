import assert from 'node:assert/strict'
import { test } from 'node:test'
import { relative, resolve } from 'node:path'
import review from './index.js'

const root = resolve(import.meta.dirname, '../../..')

/**
 * @param {{ branch?: any[], leaf?: string | null, entries?: any[], tree?: any[] }} [state]
 */
const make_pi = (state = {}) => {
  const pi = {
    commands: {},
    events: {},
    appended: [],
    messages: [],
    git_calls: [],
    exec_error: /** @type {string | null} */ (null),
    registerCommand: (name, definition) => (pi.commands[name] = definition),
    on: (name, handler) => (pi.events[name] = handler),
    appendEntry: (type, data) => {
      pi.appended.push({ type, data })
      pi.branch = [...pi.branch, { type: 'custom', customType: type, data }]
    },
    sendUserMessage: (text, options) => pi.messages.push({ text, options }),
    exec: async (command, args) => {
      pi.git_calls.push(args)
      if (pi.exec_error) return { code: 1, stdout: '', stderr: pi.exec_error }
      const output = {
        'rev-parse': 'abc1234',
        'merge-base': 'def5678'
      }[args[0]]
      return { code: 0, stdout: output, stderr: '' }
    }
  }
  review(/** @type {any} */ (pi))
  pi.branch = state.branch ?? []
  pi.leaf = state.leaf === undefined ? 'leaf-1' : state.leaf
  pi.entries = state.entries ?? []
  pi.tree = state.tree ?? [{ cancelled: false }]
  return pi
}

/** @param {ReturnType<typeof make_pi>} pi */
const make_ctx = pi => {
  const ui = {
    notes: [],
    widgets: [],
    selects: [],
    inputs: [],
    editor: '',
    answer_select: /** @type {any} */ (undefined),
    answer_input: /** @type {any} */ (undefined),
    notify: (text, level) => ui.notes.push({ text, level }),
    setWidget: (name, content) => ui.widgets.push({ name, content }),
    select: async (title, options) => (ui.selects.push({ title, options }), ui.answer_select),
    input: async (title, placeholder) => (ui.inputs.push({ title, placeholder }), ui.answer_input),
    setEditorText: text => (ui.editor = text),
    getEditorText: () => ui.editor
  }
  const ctx = {
    ui,
    cwd: root,
    idle: 0,
    navigations: [],
    sessionManager: {
      getBranch: () => pi.branch,
      getLeafId: () => pi.leaf,
      getEntries: () => pi.entries
    },
    waitForIdle: async () => (ctx.idle += 1),
    navigateTree: async (id, options) => {
      ctx.navigations.push({ id, options })
      const moved = pi.tree.shift() ?? { cancelled: false }
      if (!moved.cancelled) pi.branch = pi.branch.filter(entry => entry.customType !== 'review-session')
      return moved
    }
  }
  return ctx
}

/** @param {ReturnType<typeof make_pi>} pi */
const run = (pi, args) => {
  const ctx = make_ctx(pi)
  const done = pi.commands.soundness.handler(args, ctx)
  return { ctx, done }
}

const edited = path => [
  {
    type: 'message',
    message: { role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'edit', arguments: { path } }] }
  },
  { type: 'message', message: { role: 'toolResult', toolCallId: 't1', timestamp: 1, isError: false } }
]

test('plain /soundness runs the skill, with arguments passed through', async () => {
  const pi = make_pi()
  await run(pi, '').done
  await run(pi, ' deeper').done
  assert.equal(pi.messages[0].text, '/skill:soundness')
  assert.equal(pi.messages[1].text, '/skill:soundness deeper')
  assert.equal(pi.messages[0].options.expandPromptTemplates, true)
  assert.equal(pi.messages[0].options.deliverAs, 'steer')
})

test('an uncommitted review anchors the branch and sends the prompt', async () => {
  const pi = make_pi({ entries: [{ type: 'message', message: { role: 'user' }, id: 'first' }] })
  const { ctx, done } = run(pi, ' code uncommitted')
  await done
  assert.equal(ctx.idle, 1)
  assert.deepEqual(pi.appended, [{ type: 'review-session', data: { origin: 'leaf-1' } }])
  assert.deepEqual(ctx.navigations, [{ id: 'first', options: { summarize: false, label: 'code-review' } }])
  assert.equal(ctx.ui.editor, '')
  assert.match(pi.messages[0].text, /staged, unstaged, and untracked/)
  assert.deepEqual(ctx.ui.widgets.at(-1), {
    name: 'review',
    content: ['Review branch - /soundness done to return']
  })
})

test('a session review names only the files this session changed', async () => {
  const pi = make_pi({ branch: edited('apps/realness/lib/a.js'), leaf: 'leaf-2' })
  await run(pi, ' code session').done
  const prompt = pi.messages[0].text
  assert.match(prompt, new RegExp(`\\n- ${relative(root, resolve(root, 'apps/realness/lib/a.js'))}$`))
  assert.deepEqual(pi.appended, [{ type: 'review-session', data: { origin: 'leaf-2' } }])
})

test('a session with no changed files says so and stops', async () => {
  const pi = make_pi({ branch: [], leaf: null })
  const { ctx, done } = run(pi, ' code session')
  await done
  assert.deepEqual(ctx.ui.notes, [{ text: 'No files changed in this session', level: 'info' }])
  assert.deepEqual(pi.messages, [])
  assert.deepEqual(ctx.navigations, [])
})

test('a commit review resolves the short sha before prompting', async () => {
  const pi = make_pi()
  await run(pi, ' code commit HEAD~1').done
  assert.deepEqual(pi.git_calls, [['rev-parse', '--short', 'HEAD~1']])
  assert.match(pi.messages[0].text, /commit abc1234 introduced/)
  assert.equal(pi.messages[0].text.includes('Already'), false)
})

test('a commit review with no sha asks for one; cancelling sends nothing', async () => {
  const pi = make_pi()
  const { ctx, done } = run(pi, ' code commit')
  ctx.ui.answer_input = undefined
  await done
  assert.deepEqual(ctx.ui.inputs, [{ title: 'Commit', placeholder: 'HEAD' }])
  assert.deepEqual(pi.git_calls, [])
  assert.deepEqual(pi.messages, [])
})

test('a branch review finds the merge base from the base branch', async () => {
  const pi = make_pi()
  await run(pi, ' code branch main').done
  assert.deepEqual(pi.git_calls, [['merge-base', 'HEAD', 'main']])
  assert.match(pi.messages[0].text, /against branch 'main'\. The merge base is def5678/)
})

test('a failed git command rejects the review', async () => {
  const pi = make_pi()
  pi.exec_error = 'not a git repository'
  await assert.rejects(run(pi, ' code commit HEAD').done, /not a git repository/)
  assert.deepEqual(pi.messages, [])
})

test('the picker names each target and the chosen one wins', async () => {
  const pi = make_pi()
  const { ctx, done } = run(pi, ' code')
  ctx.ui.answer_select = 'Branch'
  ctx.ui.answer_input = 'trunk'
  await done
  assert.deepEqual(ctx.ui.selects, [{ title: 'Review', options: ['This session', 'Uncommitted', 'Commit', 'Branch'] }])
  assert.deepEqual(pi.git_calls, [['merge-base', 'HEAD', 'trunk']])
})

test('the picker cancelled sends nothing', async () => {
  const pi = make_pi()
  const { ctx, done } = run(pi, ' code')
  ctx.ui.answer_select = undefined
  await done
  assert.deepEqual(pi.messages, [])
  assert.deepEqual(pi.appended, [])
})

test('a review inside a review branch is refused', async () => {
  const pi = make_pi({ branch: [{ type: 'custom', customType: 'review-session', data: { origin: 'o' } }] })
  const { ctx, done } = run(pi, ' code uncommitted')
  await done
  assert.deepEqual(ctx.ui.notes, [{ text: 'Already reviewing. /soundness done first.', level: 'warning' }])
  assert.deepEqual(pi.appended, [])
})

test('a cancelled move in start sends no review prompt', async () => {
  const pi = make_pi({ entries: [{ type: 'message', message: { role: 'user' }, id: 'first' }] })
  pi.tree = [{ cancelled: true }]
  await run(pi, ' code uncommitted').done
  assert.deepEqual(pi.appended, [])
  assert.deepEqual(pi.messages, [])
})

test('a first review with no leaf gets an anchor so the branch can return', async () => {
  const pi = make_pi({ leaf: null })
  await run(pi, ' code uncommitted').done
  assert.deepEqual(pi.appended, [
    { type: 'review-anchor', data: {} },
    { type: 'review-session', data: { origin: null } }
  ])
})

test('/soundness done outside a review branch says so', async () => {
  const pi = make_pi()
  const { ctx, done } = run(pi, ' done')
  await done
  assert.deepEqual(ctx.ui.notes, [{ text: 'Not in a review branch', level: 'info' }])
  assert.deepEqual(ctx.navigations, [])
})

test('done returns and summarizes, seeding the editor when it is empty', async () => {
  const pi = make_pi({ branch: [{ type: 'custom', customType: 'review-session', data: { origin: 'first' } }] })
  const { ctx, done } = run(pi, ' done')
  ctx.ui.answer_select = 'Return and summarize'
  await done
  assert.equal(ctx.idle, 1)
  const [move] = ctx.navigations
  assert.equal(move.id, 'first')
  assert.equal(move.options.summarize, true)
  assert.equal(move.options.replaceInstructions, true)
  assert.match(move.options.customInstructions, /## Fix queue/)
  assert.equal(ctx.ui.editor, 'Act on the review findings')
  assert.deepEqual(ctx.ui.widgets.at(-1), { name: 'review', content: undefined })
})

test('done returns only, and keeps an editor draft', async () => {
  const pi = make_pi({ branch: [{ type: 'custom', customType: 'review-session', data: { origin: 'first' } }] })
  const { ctx, done } = run(pi, ' done')
  ctx.ui.answer_select = 'Return only'
  ctx.ui.editor = 'my draft'
  await done
  assert.deepEqual(ctx.navigations, [{ id: 'first', options: { summarize: false } }])
  assert.equal(ctx.ui.editor, 'my draft')
})

test('done cancelled leaves the review branch in place', async () => {
  const pi = make_pi({ branch: [{ type: 'custom', customType: 'review-session', data: { origin: 'first' } }] })
  const { ctx, done } = run(pi, ' done')
  ctx.ui.answer_select = 'Return and summarize'
  pi.tree = [{ cancelled: true }]
  await done
  assert.equal(ctx.ui.editor, '')
  assert.deepEqual(ctx.ui.widgets, [])
})

test('done with no choice stays put', async () => {
  const pi = make_pi({ branch: [{ type: 'custom', customType: 'review-session', data: { origin: 'first' } }] })
  const { ctx, done } = run(pi, ' done')
  ctx.ui.answer_select = undefined
  await done
  assert.deepEqual(ctx.navigations, [])
})

test('starting a session or moving the tree shows the review widget when it applies', () => {
  const pi = make_pi()
  const ctx = make_ctx(pi)
  pi.events.session_start({}, ctx)
  assert.deepEqual(ctx.ui.widgets, [{ name: 'review', content: undefined }])
  pi.branch = [{ type: 'custom', customType: 'review-session', data: { origin: 'first' } }]
  pi.events.session_tree({}, ctx)
  assert.deepEqual(ctx.ui.widgets.at(-1), {
    name: 'review',
    content: ['Review branch - /soundness done to return']
  })
})
