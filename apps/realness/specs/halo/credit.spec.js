import assert from 'node:assert/strict'
import { it } from 'node:test'
import { Store } from '../../src/halo/store.js'
import { NoCredit } from '../../src/halo/errors.js'
import { chat_handlers } from '../../src/halo/chat.js'

const A = '+14155550123'

it('c10: a store refuses a start when the owner has no credit', async () => {
  const store = new Store()
  await store.check_credit(A)
  store.credit = async () => true
  await store.check_credit(A)
  store.credit = async () => false
  await assert.rejects(store.check_credit(A), NoCredit)
})

it('c10: chat answers 402 when waking the actor needs credit', async () => {
  const sent = {}
  const response = {
    writeHead: (status, headers) => Object.assign(sent, { status, headers }),
    end: body => (sent.body = String(body ?? ''))
  }
  const chat = chat_handlers({
    store: {
      ensure_running: async () => {
        throw new NoCredit('no credit for actor time; buy credit on Account')
      }
    },
    connect: async () => assert.fail('no connect without credit')
  })
  const request = (async function* () {
    yield JSON.stringify({ message: 'hi' })
  })()
  await chat.message('a-000000000001', request, response)
  assert.equal(sent.status, 402)
})
