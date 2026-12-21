import { test } from 'node:test'
import assert from 'node:assert/strict'
import register, { as_skill_command, skill_names } from './index.js'

const commands = [
  { name: 'skill:projects', source: 'skill', description: 'Plan work as a graph' },
  { name: 'skill:critic', source: 'skill' },
  { name: 'skill:memory', source: 'skill', hidden: true },
  { name: 'memory', source: 'extension' }
]

test('skill names skip any a real command already holds', () => {
  assert.deepEqual(skill_names(commands), ['projects', 'critic'])
  assert.ok(!skill_names(commands).includes('memory'), 'a hidden skill gets no short command')
})

test('a short skill command becomes the full one, arguments kept', () => {
  const names = skill_names(commands)
  assert.equal(as_skill_command('/projects', names), '/skill:projects')
  assert.equal(as_skill_command('/projects a garden plan', names), '/skill:projects a garden plan')
  assert.equal(as_skill_command('/skill:critic', names), '/skill:critic')
})

test('anything else stays plain text', () => {
  const names = skill_names(commands)
  assert.equal(as_skill_command('/memory', names), null)
  assert.equal(as_skill_command('/new', names), null)
  assert.equal(as_skill_command('plan my week', names), null)
  assert.equal(as_skill_command('/etc/hosts is odd', names), null)
})

test('each skill gets a short command that sends the full one', async () => {
  const handlers = {}
  const registered = {}
  const sent = []
  register({
    on: (event, handler) => (handlers[event] = handler),
    getCommands: () => commands,
    registerCommand: (name, options) => (registered[name] = options),
    sendUserMessage: (text, options) => sent.push([text, options])
  })
  handlers.session_start()
  assert.deepEqual(Object.keys(registered), ['projects', 'critic'])
  await registered.projects.handler('a garden plan')
  assert.deepEqual(sent, [['/skill:projects a garden plan', { expandPromptTemplates: true, deliverAs: 'steer' }]])
})

test('a short command carries the skill description', () => {
  const handlers = {}
  const registered = {}
  register({
    on: (event, handler) => (handlers[event] = handler),
    getCommands: () => commands,
    registerCommand: (name, options) => (registered[name] = options),
    sendUserMessage: () => {}
  })
  handlers.session_start()
  assert.equal(registered.projects.description, 'Plan work as a graph')
})

test('without a UI, a short command waits until the agent settles', async () => {
  const handlers = {}
  const registered = {}
  register({
    on: (event, handler) => (handlers[event] = handler),
    getCommands: () => commands,
    registerCommand: (name, options) => (registered[name] = options),
    sendUserMessage: () => {}
  })
  handlers.session_start()
  let finished = false
  const running = registered.projects.handler('a garden plan', { hasUI: false }).then(() => (finished = true))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(finished, false, 'print mode keeps the command open while the turn runs')
  handlers.agent_settled()
  await running
  assert.equal(finished, true)
})

test('with a UI, a short command returns at once', async () => {
  const handlers = {}
  const registered = {}
  register({
    on: (event, handler) => (handlers[event] = handler),
    getCommands: () => commands,
    registerCommand: (name, options) => (registered[name] = options),
    sendUserMessage: () => {}
  })
  handlers.session_start()
  await registered.projects.handler('a garden plan', { hasUI: true })
})
