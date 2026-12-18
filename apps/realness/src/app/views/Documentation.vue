<script setup>
  import InstallGuide from '@/components/install-guide.vue'
  import AsPromptAgent from '@/components/as-prompt-agent.vue'
  import PreferencesMenu from '@/components/preferences-menu'
  import { reset_preferences } from '@/utils/preference'
  import {
    documentation_html_parts,
    changelog_html,
    vault_docs_html
  } from '@/utils/markdown'
  import { documentation_toc, vault_docs_toc } from '@/prerender/toc'
  import {
    computed,
    onMounted as mounted,
    onUnmounted as unmounted,
    ref,
    watch
  } from 'vue'
  import { useRouter as use_router } from 'vue-router'
  const router = use_router()

  const { tab } = defineProps({
    tab: { type: String, default: 'posters' }
  })

  const toc_items = computed(() => {
    if (tab === 'vault') return vault_docs_toc
    if (tab === 'changelog') return []
    return documentation_toc
  })
  const vault_content = vault_docs_html()
  const {
    before: install_before,
    after: install_after,
    realness: install_realness
  } = documentation_html_parts()
  const changelog_content = changelog_html()

  const ACTIVE_HEADING_VIEWPORT_RATIO = 0.33

  /** @param {MouseEvent} event */
  const on_content_click = event => {
    const link = event.target?.closest?.('a[href^="#"], a[href^="/"]')
    if (!link) return
    event.preventDefault()
    const href = link.getAttribute('href')
    if (href.startsWith('#')) router.replace({ hash: href })
    else router.push(href)
  }

  const active_id = ref(null)
  const pick = () => {
    const article = document.querySelector('#docs > article')
    const headings = [
      ...(article?.querySelectorAll('h2[id], h3[id], h4[id], h5[id], h6[id]') ??
        [])
    ]
    const threshold = window.innerHeight * ACTIVE_HEADING_VIEWPORT_RATIO
    let closest = null,
      best = Infinity
    for (const h of headings) {
      const dist = Math.abs(h.getBoundingClientRect().top - threshold)
      if (dist < best) {
        best = dist
        closest = h
      }
    }
    if (closest) active_id.value = closest.id
  }

  watch(active_id, id => {
    if (!id) return
    const nav = document.querySelector(
      '#docs nav[aria-label="Table of contents"]'
    )
    const link = nav?.querySelector(`a[href="#${CSS.escape(id)}"]`)
    if (!(nav instanceof HTMLElement) || !(link instanceof HTMLElement)) return
    if (nav.scrollHeight <= nav.clientHeight) return
    const link_top = link.offsetTop
    const link_bottom = link_top + link.offsetHeight
    if (link_top < nav.scrollTop) nav.scrollTop = link_top
    else if (link_bottom > nav.scrollTop + nav.clientHeight)
      nav.scrollTop = link_bottom - nav.clientHeight
  })

  mounted(() => {
    window.addEventListener('scroll', pick, { passive: true })
    pick()
  })

  unmounted(() => {
    window.removeEventListener('scroll', pick)
  })
</script>

<template>
  <section id="docs" data-page lang="en">
    <header>
      <h1>Documentation</h1>
      <nav aria-label="Topics">
        <router-link
          to="/docs"
          :aria-current="tab === 'posters' ? 'page' : undefined"
          >Thoughts</router-link
        >
        <router-link
          to="/vault/docs"
          :aria-current="tab === 'vault' ? 'page' : undefined"
          >Vault</router-link
        >
        <router-link
          to="/docs/changelog"
          :aria-current="tab === 'changelog' ? 'page' : undefined"
          >Changelog</router-link
        >
      </nav>
    </header>
    <article>
      <nav v-if="toc_items.length" aria-label="Table of contents">
        <router-link
          v-for="item in toc_items"
          :key="item.id"
          :to="`#${item.id}`"
          replace
          :data-level="item.level"
          :aria-current="item.id === active_id ? 'true' : undefined">
          {{ item.title }}
        </router-link>
      </nav>
      <section
        v-if="tab === 'vault'"
        itemprop="content"
        v-html="vault_content"
        @click="on_content_click" />
      <section v-else-if="tab === 'changelog'" itemprop="changelog">
        <h2 id="changelog">Changelog</h2>
        <section itemprop="content" v-html="changelog_content" />
      </section>
      <template v-else>
        <section
          itemprop="content"
          v-html="install_before"
          @click="on_content_click" />
        <install-guide />
        <section itemprop="content" v-html="install_after" />
        <section v-if="install_realness" itemprop="self-host">
          <section itemprop="content" v-html="install_realness" />
          <as-prompt-agent />
        </section>
        <section itemprop="preferences">
          <header>
            <button type="button" @click="reset_preferences">Reset</button>
            <h2 id="preferences">Preferences</h2>
            <p>
              Layers, geology, motion, 3D atmosphere - every poster responds to
              what you turn on. Reset everything to start clean.
            </p>
          </header>
          <preferences-menu icon />
        </section>
      </template>
    </article>
  </section>
</template>

<style lang="stylus">
  section#docs[data-page] {
    margin: 0 auto;
    padding: 0 base-line;
    max-width: support-page-width;
    container-type: inline-size;

    & > header {
      display: block;
      padding: 0;
      margin-bottom: base-line * 2;

      h1 {
        margin-top: 0;
        text-align: center;
        color: var(--emphasis);
      }

      nav[aria-label='Topics'] {
        display: flex;
        justify-content: center;
        gap: base-line;

        a {
          color: var(--accent);
          text-decoration: none;
          padding-block: base-line * 0.25;
          border-block-end: 2px solid transparent;

          &[aria-current='page'] {
            color: var(--emphasis);
            border-block-end-color: var(--emphasis);
          }
        }
      }
    }

    & > article {
      display: block;


      & > nav[aria-label='Table of contents'] {
        display: block;
        column-width: base-line * 8;
        column-gap: base-line;
        column-fill: balance;
        column-rule: round(base-line * 0.1, 2) solid var(--emphasis);
        margin-bottom: base-line * 2;


        & > a {
          display: block;
          color: var(--accent);
          text-decoration: none;
          break-inside: avoid;
          line-height: 1.66;
          transition: color 150ms ease;
          touch-action: manipulation;

          &:hover,
          &[aria-current='true'] {
            color: var(--emphasis);
          }

          &[data-level='3'] {
            padding-left: base-line * 0.11;
            line-height: 1.33;
            font-size: smaller;

            &:before {
              content: '-';
              margin-right: base-line * 0.11;
            }
          }

          &[data-level='4'],
          &[data-level='5'],
          &[data-level='6'] {
            padding-left: base-line * 0.66;
            line-height: 1.33;
            font-size: smaller;

            &:before {
              content: '-';
              margin-right: base-line * 0.11;
            }
          }
        }
      }

      & > :not(nav) {
        min-width: 0;
        padding-inline: base-line * 0.5;
      }

      & > section[aria-label='Install Realness'] {
        margin-top: base-line;
      }

      & > section[itemprop='self-host'] {
        margin-top: base-line * 3;
      }

      & > section[itemprop='preferences'] {
        margin-top: base-line * 3;

        & > header {
          margin-bottom: base-line * 2;

          & > h2 {
            color: var(--emphasis);
          }

          & > p {
            max-width: base-line * 28;
            margin-bottom: base-line * 2;
            line-height: 1.66;
          }

          & > button {
            float: right;
            margin-left: base-line;
            padding-inline: base-line;
            border: round(base-line * 0.1, 2) solid var(--emphasis);
            border-radius: base-line * 0.33;
            background: none;
            color: var(--emphasis);
            cursor: pointer;
            font: inherit;

            &:hover,
            &:focus-visible {
              background: var(--emphasis);
              color: var(--contrast);
            }
          }
        }
      }

      & > section[itemprop='changelog'] {
        & > h2 {
          color: var(--emphasis);
        }
      }
    }
  }
</style>

<style>
  @container (min-width: 43rem) {
    section#docs[data-page] > article {
      display: grid;
      grid-template-columns: calc(var(--base-line) * 10) minmax(0, 1fr);
      gap: calc(var(--base-line) * 1.5);
      align-items: start;

      & > nav[aria-label='Table of contents'] {
        grid-column: 1;
        grid-row: 1 / -1;
        column-width: auto;
        column-count: 1;
        column-rule: none;
        padding-right: calc(var(--base-line) * 0.75);
        margin-bottom: 0;
        position: sticky;
        top: var(--base-line);
        max-height: calc(100dvh - var(--base-line) * 4);
        overflow-y: auto;
        border-right: round(base-line * 0.1, 2) solid var(--emphasis);
      }

      & > :not(nav) {
        grid-column: 2;
      }
    }
  }
</style>
