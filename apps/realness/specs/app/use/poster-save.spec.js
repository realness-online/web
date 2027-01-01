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

  it('writes the layers the page keeps beside the poster', async () => {
    document.body.innerHTML = `<figure><svg xmlns="http://www.w3.org/2000/svg" itemtype="https://schema.org/VisualArtwork" itemid="/+1/posters/1"><use href="#sediment"/></svg><svg data-poster-symbol-defs><symbol id="sediment"><path d="M0 0"/></symbol></svg></figure>`
    const element = document.querySelector('[itemid]')
    await save_poster_where(element, { save: PLAN_POSTER })
    const blob = vi.mocked(upload).mock.calls[0][1]
    expect(await blob.text()).toContain('<symbol id="sediment">')
    document.body.innerHTML = ''
  })

  it('leaves the pen overlay out and keeps the subjects', async () => {
    document.body.innerHTML = `<figure><svg xmlns="http://www.w3.org/2000/svg" itemtype="https://schema.org/VisualArtwork" itemid="/+1/posters/1"><g data-v-app=""><g data-mask-pen=""><path d="M1 1"/></g></g><metadata><g itemprop="subject"></g></metadata></svg></figure>`
    await save_poster_where(document.querySelector('[itemid]'), {
      save: PLAN_POSTER
    })
    const text = await vi.mocked(upload).mock.calls[0][1].text()
    expect(text).not.toContain('data-mask-pen')
    expect(text).toContain('itemprop="subject"')
    document.body.innerHTML = ''
  })

  it('writes nothing without a target', async () => {
    expect(await save_poster_where(poster(), {})).toBeNull()
    expect(upload).not.toHaveBeenCalled()
  })
})
