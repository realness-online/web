import { describe, expect, it } from 'vite-plus/test'
import { voiced } from '@/utils/chat-voice'
import { VOICES, voice_page } from '#root/lib/voice.js'

const chat = `Voice.\n\n${VOICES.plain}\n\nBe direct.\n`

const store_with = pages => ({
  url: async path => path,
  fetch_file: async path =>
    path in pages
      ? new Response(pages[path])
      : new Response('', { status: 404 })
})

describe('chat voice', () => {
  it('writes in the voice the person picked', async () => {
    const pages = { 'people/+1415/vault/Voice.html': voice_page('ste-80') }
    const voice = voiced(chat, {
      owner: () => '+1415',
      store: store_with(pages)
    })
    await voice.ready
    expect(voice.text()).toContain(VOICES['ste-80'])
    expect(voice.text()).not.toContain(VOICES.plain)
  })

  it('off keeps the other voice rules', async () => {
    const pages = { 'people/+1415/vault/Voice.html': voice_page('off') }
    const voice = voiced(chat, {
      owner: () => '+1415',
      store: store_with(pages)
    })
    await voice.ready
    expect(voice.text()).toBe('Voice.\n\n\nBe direct.\n')
  })

  it('stays plain with no page, no store, or no one signed in', async () => {
    for (const where of [
      { owner: () => '+1415', store: store_with({}) },
      { owner: () => '+1415', store: null },
      { owner: () => undefined, store: store_with({}) }
    ]) {
      const voice = voiced(chat, where)
      await voice.ready
      expect(voice.text()).toBe(chat)
    }
  })

  it('a change shows on the next turn', async () => {
    const pages = { 'people/+1415/vault/Voice.html': voice_page('plain') }
    const voice = voiced(chat, {
      owner: () => '+1415',
      store: store_with(pages)
    })
    await voice.ready
    pages['people/+1415/vault/Voice.html'] = voice_page('ste-80')
    expect(voice.text()).toContain(VOICES.plain)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(voice.text()).toContain(VOICES['ste-80'])
  })
})
