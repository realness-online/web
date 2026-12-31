import { test } from 'node:test'
import assert from 'node:assert/strict'
import hook_guard from './index.js'

const start = () => {
  const handlers = {}
  hook_guard({ on: (name, fn) => (handlers[name] = fn) })
  return {
    say: text => handlers.input({ source: 'interactive', text }),
    blocks: command => Boolean(handlers.tool_call({ toolName: 'bash', input: { command } }))
  }
}

test('a commit with --no-verify is blocked', () => {
  assert.equal(start().blocks('git commit --no-verify -m "v3.1.4" && git push'), true)
})

test('a commit with -n is blocked', () => {
  assert.equal(start().blocks('git commit -qn -m fix'), true)
})

test('hooks turned off for one command are blocked', () => {
  assert.equal(start().blocks('git -c core.hooksPath=/dev/null commit -m x'), true)
})

test('a plain commit runs', () => {
  assert.equal(start().blocks('git add a.js && git commit -m "Fix the header"'), false)
})

test('a skip the person asks for runs', () => {
  const guard = start()
  guard.say('yeah commit the readme with no-verify')
  assert.equal(guard.blocks('git commit --no-verify -m readme'), false)
})

test('the ask lasts one message', () => {
  const guard = start()
  guard.say('commit with no-verify')
  guard.say('now push it')
  assert.equal(guard.blocks('git push --no-verify'), true)
})

const flag = ['--no', 'verify'].join('-')

test('a heredoc that quotes the skip flag runs', () => {
  assert.equal(start().blocks(`cat > plan.md <<'EOF'\n- Hook guard: ${flag} only when Scott asks.\nEOF`), false)
})

test('a commit that skips hooks after a heredoc is blocked', () => {
  assert.equal(start().blocks(`cat > a.md <<'EOF'\ntext\nEOF\ngit commit ${flag} -m x`), true)
})
