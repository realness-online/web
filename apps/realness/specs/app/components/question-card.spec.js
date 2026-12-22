import { describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import QuestionCard from '@/components/question-card.vue'

const card_for = ({ attachTo, ...props } = {}) =>
  mount(QuestionCard, {
    attachTo,
    props: {
      title: 'Fake queue',
      question: 'Which one?',
      items: [
        { id: 1, name: 'One' },
        { id: 2, name: 'Two' }
      ],
      itemKey: item => item.id,
      answers: () => [
        { value: 'a', label: 'Alpha', guess: true },
        { value: 'b', label: 'Beta' }
      ],
      send: vi.fn(async () => {}),
      revert: vi.fn(async () => {}),
      done: value => `Chose ${value}`,
      left: n => `${n} left`,
      empty: 'Nothing left.',
      ...props
    },
    slots: { item: '<p class="item">{{ params.item.name }}</p>' }
  })

describe('@/components/question-card', () => {
  it('shows one item, its answers with key hints, and answers by key', async () => {
    const send = vi.fn(async () => {})
    const page = card_for({ send })
    expect(page.get('h2').text()).toBe('Fake queue')
    expect(page.get('small').text()).toBe('2 left')
    expect(page.get('.item').text()).toBe('One')
    expect(page.get('button[data-guess]').text()).toContain('Alpha')
    expect(page.findAll('kbd')[0].text()).toBe('1')
    await page.trigger('keydown', { key: '2' })
    await new Promise(resolve => setTimeout(resolve))
    expect(send).toHaveBeenCalledWith({ id: 1, name: 'One' }, 'b')
    expect(page.text()).toContain('Chose b')
    expect(page.get('.item').text()).toBe('Two')
  })

  it('answers a number key pressed with nothing focused', async () => {
    const send = vi.fn(async () => {})
    const page = card_for({ send, attachTo: document.body })
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', bubbles: true })
    )
    await new Promise(resolve => setTimeout(resolve))
    expect(send).toHaveBeenCalledWith({ id: 1, name: 'One' }, 'a')
    page.unmount()
  })

  it('undo calls revert and brings the item back', async () => {
    const revert = vi.fn(async () => {})
    const page = card_for({ revert })
    await page.get('button[data-guess]').trigger('click')
    await new Promise(resolve => setTimeout(resolve))
    expect(page.get('.item').text()).toBe('Two')
    await page.get('button[aria-keyshortcuts="U"]').trigger('click')
    await new Promise(resolve => setTimeout(resolve))
    expect(revert).toHaveBeenCalledWith({ id: 1, name: 'One' }, 'a')
    expect(page.get('.item').text()).toBe('One')
    expect(page.get('small').text()).toBe('2 left')
  })

  it('omits Undo when the answer has no revert', async () => {
    const page = card_for({ revert: null })
    await page.get('button[data-guess]').trigger('click')
    await new Promise(resolve => setTimeout(resolve))
    expect(page.text()).toContain('Chose a')
    expect(page.find('button[aria-keyshortcuts="U"]').exists()).toBe(false)
  })

  it('offers Discuss for the current item and leaves the queue alone', async () => {
    const page = card_for()
    await page
      .findAll('footer button')
      .find(button => button.text() === 'Discuss')
      .trigger('click')
    expect(page.emitted('discuss')[0]).toEqual([{ id: 1, name: 'One' }])
    expect(page.get('.item').text()).toBe('One')
  })

  it('asks before a choice that needs confirmation', async () => {
    const send = vi.fn(async () => {})
    const page = card_for({
      send,
      confirm: (_item, value) =>
        value === 'b'
          ? { message: 'This loses data.', label: 'Yes, lose it' }
          : null
    })
    await page
      .findAll('menu button')
      .find(button => button.text().includes('Beta'))
      .trigger('click')
    expect(send).not.toHaveBeenCalled()
    expect(page.get('.confirm').text()).toContain('This loses data.')
    await page
      .findAll('.confirm button')
      .find(button => button.text().includes('Yes, lose it'))
      .trigger('click')
    await new Promise(resolve => setTimeout(resolve))
    expect(send).toHaveBeenCalledWith({ id: 1, name: 'One' }, 'b')
  })

  it('later moves the item to the end by key L', async () => {
    const page = card_for()
    expect(page.findAll('.item').map(node => node.text())).toEqual(['One'])
    await page.trigger('keydown', { key: 'l' })
    expect(page.get('.item').text()).toBe('Two')
  })
})
