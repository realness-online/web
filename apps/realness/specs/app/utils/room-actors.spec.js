import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { with_actors } from '@/utils/room-actors'
import { gate_api } from '@/utils/gate'

vi.mock('@/utils/gate', () => ({ gate_api: vi.fn() }))

const user = { getIdToken: () => Promise.resolve('token') }
const plan_page = actor =>
  new Response(
    `<article itemscope itemtype="/plan" itemid="/+1/projects/1"><span itemprop="path">Projects/x/index.md</span>${actor ? `<span itemprop="actor">${actor}</span>` : ''}</article>`
  )

after_each(() => {
  vi.unstubAllGlobals()
  vi.mocked(gate_api).mockReset()
})

describe('room actors', () => {
  it('r3: names each computer, its state, and the one chat runs on', async () => {
    vi.mocked(gate_api).mockResolvedValue({
      actors: [
        { id: 'a-1', state: 'stopped', last_activity: '2026-12-01' },
        { id: 'a-2', state: 'running', last_activity: '2026-12-03' }
      ]
    })
    expect(await with_actors({ path: '/' }, user)).toEqual({
      path: '/',
      actors: [
        { id: 'a-1', state: 'stopped' },
        { id: 'a-2', state: 'running', own: true }
      ]
    })
  })

  it('t2: on a plan page, names the plan’s actor, or none, and never its file', async () => {
    vi.mocked(gate_api).mockResolvedValue({
      actors: [{ id: 'a-1', state: 'idle', last_activity: '2026-12-01' }]
    })
    const fetched = vi.fn(() => Promise.resolve(plan_page('a-1')))
    vi.stubGlobal('fetch', fetched)
    const note = { itemid: '/+1/projects/1', file: 'Projects/x/index.md' }
    expect((await with_actors({ note }, user)).note).toEqual({
      itemid: '/+1/projects/1',
      actor: 'a-1'
    })
    expect(fetched.mock.calls[0][0]).toBe(
      '/v1/vault/plan?path=Projects%2Fx%2Findex.md'
    )
    fetched.mockImplementation(() => Promise.resolve(plan_page('')))
    expect((await with_actors({ note }, user)).note.actor).toBe(null)
  })

  it('r3: a person with no computers reads as an empty list', async () => {
    vi.mocked(gate_api).mockResolvedValue({ actors: [] })
    expect(await with_actors({ path: '/' }, user)).toEqual({
      path: '/',
      actors: []
    })
  })

  it('r3: computers that cannot be read show as unknown, with why', async () => {
    vi.mocked(gate_api).mockRejectedValue(new Error('halo down'))
    const context = { path: '/' }
    expect(await with_actors(context, user)).toEqual({
      path: '/',
      actors: null,
      actors_error: 'halo down'
    })
    expect(await with_actors(context, null)).toBe(context)
    const note = { itemid: '/+1/projects/1', file: 'Projects/x/index.md' }
    expect((await with_actors({ note }, user)).note).toEqual({
      itemid: '/+1/projects/1'
    })
    expect(await with_actors(null, user)).toBe(null)
  })
})
