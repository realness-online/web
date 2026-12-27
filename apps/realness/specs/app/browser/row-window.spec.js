import {
  afterEach as after_each,
  describe,
  expect,
  it,
  vi
} from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick as next_tick, reactive, ref } from 'vue'
import { use_row_window } from '@/use/row-window'
import AsConversation from '@/components/chat/as-conversation.vue'

vi.mock('@/utils/chat-parts', () => ({ create_parts: () => () => {} }))

const VIEW = 400
const ROW = 100
const SUBPIXEL = 1

const frame = () => new Promise(resolve => requestAnimationFrame(resolve))

/** Frames until the scroll position and the drawn rows hold for two frames. */
const settle = async scroller => {
  let last = ''
  let still = 0
  for (let i = 0; i < 60; i++) {
    await frame()
    const now = `${scroller.scrollTop}:${scroller.scrollHeight}:${scroller.querySelectorAll('li').length}`
    still = now === last ? still + 1 : 0
    if (still === 2) return
    last = now
  }
}

const range = (length, of = i => i) => Array.from({ length }, (_, i) => of(i))

/** Top of a drawn row against the top of the scroll box, or null. */
const row_top = (scroller, index) => {
  const row = scroller.querySelector(`li[data-index="${index}"]`)
  if (!row) return null
  return row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

/** The first row whose top is at or below the scroll box's top edge. */
const first_whole = scroller => {
  const top = scroller.getBoundingClientRect().top
  const rows = [...scroller.querySelectorAll('li[data-index]')]
  const row = rows.find(li => li.getBoundingClientRect().top >= top - SUBPIXEL)
  return {
    index: Number(row.dataset.index),
    top: row_top(scroller, Number(row.dataset.index))
  }
}

/** Each sample point in the scroll box lies on a drawn row. */
const covered = scroller => {
  const box = scroller.getBoundingClientRect()
  const rects = [...scroller.querySelectorAll('li')].map(li =>
    li.getBoundingClientRect()
  )
  return [0.05, 0.5, 0.95].every(f => {
    const y = box.top + Math.min(box.height, scroller.scrollHeight) * f
    return rects.some(r => r.top <= y && r.bottom >= y)
  })
}

const at_end = scroller =>
  scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= SUBPIXEL

let wrapper
after_each(() => {
  wrapper?.unmount()
  wrapper = undefined
})

/**
 * A scroll box of rows with set heights, drawn through the row window.
 * @param {{ heights: number[], estimate?: (index: number) => number, from?: object, row?: (index: number) => any }} options
 */
const draw = async ({ heights, estimate, from, row }) => {
  const sizes = reactive([...heights])
  const shared = {}
  const Rows = defineComponent(() => {
    const scroller = ref(null)
    const win = use_row_window(scroller, {
      count: () => sizes.length,
      estimate: estimate ?? (index => sizes[index] ?? 50),
      from
    })
    shared.win = win
    return () => {
      const { start, end, top, bottom } = win.range.value
      return h(
        'div',
        {
          ref: scroller,
          style: { height: `${VIEW}px`, overflowY: 'auto', width: '300px' }
        },
        h(
          'ol',
          {
            style: {
              margin: 0,
              padding: `${top}px 0 ${bottom}px`,
              listStyle: 'none'
            }
          },
          range(end - start, i => start + i).map(index =>
            h(
              'li',
              {
                key: index,
                'data-index': index,
                style: {
                  height:
                    sizes[index] == null ? undefined : `${sizes[index]}px`,
                  margin: 0
                }
              },
              row ? row(index) : String(index)
            )
          )
        )
      )
    }
  })
  wrapper = mount(Rows, { attachTo: document.body })
  await next_tick()
  const scroller = wrapper.element
  await settle(scroller)
  return { scroller, sizes, win: shared.win }
}

describe('row window: keep place (virtua compensation, by item position, while idle)', () => {
  it('compensates a row fully above the screen that grows', async () => {
    const { scroller, sizes } = await draw({ heights: range(100, () => ROW) })
    scroller.scrollTop = ROW * 4
    await settle(scroller)
    sizes[2] = ROW * 2
    await settle(scroller)
    expect(Math.abs(scroller.scrollTop - ROW * 5)).toBeLessThanOrEqual(SUBPIXEL)
  })

  it('compensates a row whose bottom rests on the top edge', async () => {
    const { scroller, sizes } = await draw({ heights: range(100, () => ROW) })
    scroller.scrollTop = ROW * 4
    await settle(scroller)
    sizes[3] = ROW * 2
    await settle(scroller)
    expect(Math.abs(scroller.scrollTop - ROW * 5)).toBeLessThanOrEqual(SUBPIXEL)
  })

  it('compensates a row fully above the screen that shrinks', async () => {
    const { scroller, sizes } = await draw({ heights: range(100, () => ROW) })
    scroller.scrollTop = ROW * 4
    await settle(scroller)
    sizes[2] = ROW / 2
    await settle(scroller)
    expect(
      Math.abs(scroller.scrollTop - (ROW * 4 - ROW / 2))
    ).toBeLessThanOrEqual(SUBPIXEL)
  })

  it('holds the first whole row when a row across the top edge grows (Pierre anchor)', async () => {
    const { scroller, sizes } = await draw({ heights: range(100, () => ROW) })
    scroller.scrollTop = ROW * 4 + ROW / 2
    await settle(scroller)
    const before = first_whole(scroller)
    sizes[4] = ROW * 2
    await settle(scroller)
    expect(
      Math.abs(row_top(scroller, before.index) - before.top)
    ).toBeLessThanOrEqual(SUBPIXEL)
  })

  it('leaves the place alone when a row below the screen grows', async () => {
    const { scroller, sizes } = await draw({ heights: range(100, () => ROW) })
    scroller.scrollTop = ROW * 4
    await settle(scroller)
    sizes[20] = ROW * 3
    await settle(scroller)
    expect(Math.abs(scroller.scrollTop - ROW * 4)).toBeLessThanOrEqual(SUBPIXEL)
  })
})

describe('row window: width change (virtua resize jump compensation)', () => {
  const words = index => 'word '.repeat(10 + ((index * 37) % 120))

  it('keeps the first whole row in place when the box narrows, then widens', async () => {
    const { scroller } = await draw({
      heights: range(400, () => null),
      estimate: () => 60,
      row: words
    })
    scroller.scrollTop = scroller.scrollHeight / 2
    await settle(scroller)
    const before = first_whole(scroller)
    scroller.style.width = '180px'
    await settle(scroller)
    expect(
      Math.abs(row_top(scroller, before.index) - before.top)
    ).toBeLessThanOrEqual(SUBPIXEL)
    scroller.style.width = '300px'
    await settle(scroller)
    expect(
      Math.abs(row_top(scroller, before.index) - before.top)
    ).toBeLessThanOrEqual(SUBPIXEL)
  })
})

describe('row window: fast scroll (virtua jump write)', () => {
  const HEIGHTS = [20, 40, 80, 77]

  for (const guess of [30, 50, 80])
    it(`never rolls back a fast scroll into rows not yet measured, estimate ${guess}`, async () => {
      const { scroller } = await draw({
        heights: range(1000, i => HEIGHTS[i % HEIGHTS.length]),
        estimate: () => guess
      })
      let lost = 0
      let at = 0
      for (let i = 0; i < 25; i++) {
        if (i > 0 && at - scroller.scrollTop > SUBPIXEL)
          lost += at - scroller.scrollTop
        at = Math.min(at + 1500, scroller.scrollHeight - scroller.clientHeight)
        scroller.scrollTop = at
        await frame()
      }
      expect(lost).toBe(0)
    })

  it('never shows a blank screen after a jump', async () => {
    const { scroller } = await draw({
      heights: range(1000, i => HEIGHTS[i % HEIGHTS.length]),
      estimate: () => 50
    })
    let blank = 0
    for (let i = 0; i < 20; i++) {
      scroller.scrollTop = (((i * 7919) % 20) / 20) * scroller.scrollHeight
      await frame()
      await frame()
      if (!covered(scroller)) blank++
    }
    expect(blank).toBe(0)
  })
})

describe('row window: late content (virtua lazy content)', () => {
  const tall =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="240"/>'
    )

  it('keeps the place when an image above the screen loads', async () => {
    const { scroller } = await draw({
      heights: range(60, () => null),
      estimate: () => 24,
      row: index =>
        index === 2
          ? h('img', { src: tall, style: { display: 'block' } })
          : String(index)
    })
    scroller.scrollTop = ROW * 10
    await settle(scroller)
    const before = first_whole(scroller)
    await expect.poll(() => document.querySelector('img')?.complete).toBe(true)
    await settle(scroller)
    expect(
      Math.abs(row_top(scroller, before.index) - before.top)
    ).toBeLessThanOrEqual(SUBPIXEL)
  })
})

describe('row window: stick to the end (virtua stick to bottom)', () => {
  it('stays at the end while the last row grows, as a reply streams', async () => {
    const { scroller, sizes, win } = await draw({
      heights: range(200, () => ROW)
    })
    win.scroll_to_index(199, { align: 'end' })
    await settle(scroller)
    for (let i = 0; i < 10; i++) {
      sizes[199] += 37
      await settle(scroller)
      expect(at_end(scroller)).toBe(true)
    }
  })

  it('stays at the end when rows are added', async () => {
    const { scroller, sizes, win } = await draw({
      heights: range(200, () => ROW)
    })
    win.scroll_to_index(199, { align: 'end' })
    await settle(scroller)
    sizes.push(ROW, ROW * 2)
    await settle(scroller)
    expect(at_end(scroller)).toBe(true)
  })

  it('does not move a reader who scrolled up when rows are added', async () => {
    const { scroller, sizes } = await draw({ heights: range(200, () => ROW) })
    scroller.scrollTop = ROW * 50
    await settle(scroller)
    sizes.push(ROW, ROW)
    await settle(scroller)
    expect(Math.abs(scroller.scrollTop - ROW * 50)).toBeLessThanOrEqual(
      SUBPIXEL
    )
  })
})

describe('row window: jump to a row (virtua scrollToIndex, Pierre spanScroll)', () => {
  const heights = range(1000, i => 40 + ((i * 53) % 160))

  for (const index of [0, 500, 999])
    for (const align of ['start', 'center', 'end'])
      it(`puts row ${index} at the ${align}, with estimated heights`, async () => {
        const { scroller, win } = await draw({ heights, estimate: () => 50 })
        win.scroll_to_index(index, { align })
        await settle(scroller)
        const top = row_top(scroller, index)
        const height = heights[index]
        const max = scroller.scrollHeight - scroller.clientHeight
        if (
          scroller.scrollTop <= SUBPIXEL ||
          scroller.scrollTop >= max - SUBPIXEL
        ) {
          expect(top).not.toBeNull()
          return
        }
        const want = {
          start: 0,
          center: (VIEW - height) / 2,
          end: VIEW - height
        }[align]
        expect(Math.abs(top - want)).toBeLessThanOrEqual(SUBPIXEL)
      })
})

describe('row window: estimates settle (Pierre measured heights)', () => {
  it('reaches the true total height after every row is seen', async () => {
    const heights = range(300, i => 30 + ((i * 29) % 90))
    const { scroller } = await draw({ heights, estimate: () => 50 })
    while (!at_end(scroller)) {
      scroller.scrollTop += VIEW
      await settle(scroller)
    }
    const total = heights.reduce((sum, size) => sum + size, 0)
    expect(Math.abs(scroller.scrollHeight - total)).toBeLessThanOrEqual(
      SUBPIXEL
    )
  })
})

describe('row window: quirks (virtua quirk)', () => {
  it('keeps rows and place when the box is hidden, then shown', async () => {
    const { scroller } = await draw({ heights: range(200, () => ROW) })
    scroller.scrollTop = ROW * 50
    await settle(scroller)
    scroller.style.display = 'none'
    await settle(scroller)
    scroller.style.display = ''
    await settle(scroller)
    expect(Math.abs(scroller.scrollTop - ROW * 50)).toBeLessThanOrEqual(
      SUBPIXEL
    )
    expect(covered(scroller)).toBe(true)
  })

  it('keeps the place under CSS zoom', async () => {
    document.body.style.zoom = '1.5'
    try {
      const { scroller, sizes } = await draw({ heights: range(100, () => ROW) })
      scroller.scrollTop = ROW * 4
      await settle(scroller)
      sizes[2] = ROW * 2
      await settle(scroller)
      expect(Math.abs(scroller.scrollTop - ROW * 5)).toBeLessThanOrEqual(
        SUBPIXEL
      )
    } finally {
      document.body.style.zoom = ''
    }
  })

  it('lays fractional rows end to end, with no gap or overlap', async () => {
    const { scroller } = await draw({
      heights: range(300, () => 33.3),
      estimate: () => 50
    })
    scroller.scrollTop = scroller.scrollHeight / 2
    await settle(scroller)
    const rects = [...scroller.querySelectorAll('li')].map(li =>
      li.getBoundingClientRect()
    )
    for (let i = 1; i < rects.length; i++)
      expect(Math.abs(rects[i].top - rects[i - 1].bottom)).toBeLessThanOrEqual(
        SUBPIXEL
      )
  })

  it('raises no ResizeObserver loop error', async () => {
    const errors = []
    const on_error = event => errors.push(event.message)
    window.addEventListener('error', on_error)
    try {
      const { scroller, sizes } = await draw({
        heights: range(200, () => ROW),
        estimate: () => 30
      })
      for (let i = 0; i < 10; i++) {
        scroller.scrollTop += 900
        sizes[Math.floor(scroller.scrollTop / ROW)] += 20
        await settle(scroller)
      }
    } finally {
      window.removeEventListener('error', on_error)
    }
    expect(errors.filter(message => /ResizeObserver/.test(message))).toEqual([])
  })
})

describe('row window: reopen (virtua cache restore)', () => {
  it('restores the place from a snapshot', async () => {
    const heights = range(500, i => 40 + ((i * 53) % 160))
    const first = await draw({ heights, estimate: () => 50 })
    first.win.scroll_to_index(250, { align: 'start' })
    await settle(first.scroller)
    const snapshot = first.win.snapshot()
    wrapper.unmount()
    const again = await draw({ heights, estimate: () => 50, from: snapshot })
    expect(Math.abs(row_top(again.scroller, 250))).toBeLessThanOrEqual(SUBPIXEL)
  })
})

describe('chat draws only nearby turns', () => {
  const turns = count =>
    range(count, i =>
      i % 2
        ? { sender: 'Realness', text: 'An answer. '.repeat(1 + (i % 9)) }
        : { sender: 'You', text: `Question ${i}` }
    )

  const open_chat = async count => {
    const chat = {
      messages: ref(turns(count)),
      draft: ref(''),
      status: ref(''),
      working: ref(false),
      send: vi.fn()
    }
    wrapper = mount(AsConversation, {
      props: { chat },
      attachTo: document.body
    })
    const list =
      wrapper.element.querySelector?.('ol[data-chat]') ??
      document.querySelector('ol[data-chat]')
    const scroller = list.closest('[data-chat-scroll]') ?? list
    scroller.style.height = `${VIEW}px`
    await settle(scroller)
    return { chat, scroller }
  }

  it('keeps under 60 turns in the page for a 500-turn chat', async () => {
    const { scroller } = await open_chat(500)
    expect(
      scroller.querySelectorAll('li[itemtype="https://schema.org/Message"]')
        .length
    ).toBeLessThan(60)
  })

  it('opens at the newest turn', async () => {
    const { scroller } = await open_chat(500)
    expect(at_end(scroller)).toBe(true)
  })

  it('stays at the newest turn while a reply streams', async () => {
    const { chat, scroller } = await open_chat(500)
    const messages = chat.messages.value
    for (let i = 0; i < 8; i++) {
      chat.messages.value = [
        ...messages.slice(0, -1),
        {
          ...messages.at(-1),
          text: messages.at(-1).text + ' more words'.repeat(20 * (i + 1))
        }
      ]
      await settle(scroller)
      expect(at_end(scroller)).toBe(true)
    }
  })

  it('leaves a reader who scrolled up in place while a reply streams', async () => {
    const { chat, scroller } = await open_chat(500)
    scroller.scrollTop -= VIEW * 6
    await settle(scroller)
    const { index, top } = first_whole(scroller)
    const messages = chat.messages.value
    for (let i = 0; i < 4; i++) {
      chat.messages.value = [
        ...messages.slice(0, -1),
        { ...messages.at(-1), text: 'more words '.repeat(40 * (i + 1)) }
      ]
      await settle(scroller)
    }
    expect(Math.abs(row_top(scroller, index) - top)).toBeLessThanOrEqual(
      SUBPIXEL
    )
  })

  it('jumps from the first turn to the newest with the latest button', async () => {
    const { scroller } = await open_chat(500)
    for (let i = 0; i < 400 && scroller.scrollTop > 0; i++) {
      scroller.scrollTop = 0
      await settle(scroller)
    }
    scroller.dispatchEvent(new Event('scroll'))
    await settle(scroller)
    document.querySelector('button[data-latest]').click()
    await settle(scroller)
    await settle(scroller)
    expect(at_end(scroller)).toBe(true)
    expect(scroller.textContent).toContain('Question 498')
  })

  it('keeps the first whole turn in place when thinking opens', async () => {
    const { chat, scroller } = await open_chat(500)
    chat.messages.value = chat.messages.value.map(message =>
      message.sender === 'Realness'
        ? { ...message, thinking: 'a long thought. '.repeat(30) }
        : message
    )
    await settle(scroller)
    scroller.scrollTop -= VIEW * 6
    await settle(scroller)
    const { index, top } = first_whole(scroller)
    scroller.querySelector('details[data-thinking] summary').click()
    await settle(scroller)
    expect(scroller.querySelector('details[data-thinking]').open).toBe(true)
    expect(Math.abs(row_top(scroller, index) - top)).toBeLessThanOrEqual(
      SUBPIXEL
    )
  })

  it('reaches the first turn by scrolling up', async () => {
    const { scroller } = await open_chat(500)
    for (let i = 0; i < 400 && scroller.scrollTop > 0; i++) {
      scroller.scrollTop -= VIEW * 4
      await settle(scroller)
    }
    expect(scroller.querySelector('meta[itemprop="sender"]')).not.toBeNull()
    expect(scroller.textContent).toContain('Question 0')
    expect(
      scroller.querySelectorAll('li[itemtype="https://schema.org/Message"]')
        .length
    ).toBeLessThan(60)
  })
})
