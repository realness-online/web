import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { save_path_of, save_poster_where } from '@/use/poster-save'
import { upload } from '@/utils/serverless'

vi.mock('@/utils/serverless', () => ({
  upload: vi.fn(() => Promise.resolve())
}))

const PLAN_POSTER = 'people/+1/vault/Projects/Haight/poster.svg'

after_each(() => vi.mocked(upload).mockClear())

const poster = () => {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  element.setAttribute('itemid', '/+1/posters/1')
  return element
}

describe('the save target on a poster page', () => {
  it('is the plan path when the query names one', () => {
    expect(save_path_of({ save: PLAN_POSTER })).toBe(PLAN_POSTER)
  })

  it('is nothing for a page without one', () => {
    expect(save_path_of({})).toBeNull()
    expect(save_path_of(null)).toBeNull()
    expect(save_path_of({ save: 'Thoughts/poster.svg' })).toBeNull()
    expect(save_path_of({ save: 'people/+1/vault/x.png' })).toBeNull()
  })
})

describe('saving a poster back to its plan', () => {
  it('writes the page path with the poster markup', async () => {
    expect(await save_poster_where(poster(), { save: PLAN_POSTER })).toBe(
      PLAN_POSTER
    )
    expect(upload).toHaveBeenCalledOnce()
    expect(vi.mocked(upload).mock.calls[0][0]).toBe(PLAN_POSTER)
  })

  it('writes nothing without a target', async () => {
    expect(await save_poster_where(poster(), {})).toBeNull()
    expect(upload).not.toHaveBeenCalled()
  })
})
