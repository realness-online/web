<script setup>
  import AboutTabs from '@/components/about-tabs.vue'
  import PlanCover from '@/components/plan/as-cover.vue'
  import {
    draw_diagrams,
    hide_until_drawn,
    reveal_when_drawn
  } from '@/utils/diagrams'
  import { read_plans } from '@/utils/vault-items'
  import {
    nextTick as next_tick,
    onMounted as on_mounted,
    provide,
    ref
  } from 'vue'

  /** How many shared plans the page shows before it stops reading. */
  const SHOWN = 3

  /** @type {import('vue').Ref<import('@/types').PlanSummary[]>} */
  const shared = ref([])
  /** @type {Map<string, Element>} */
  const covers = new Map()

  provide('plan_seen', (path, element) => {
    covers.set(path, element)
    return () => covers.delete(path)
  })

  /** The plans anyone may open, newest first: the product, not a description. */
  on_mounted(async () => {
    hide_until_drawn()
    const response = await fetch('/v1/vault/projects')
    const plans = response.ok ? read_plans(await response.text()) : []
    shared.value = plans
      .toSorted((a, b) => b.created.localeCompare(a.created))
      .slice(0, SHOWN)
      .map(plan => ({ ...plan, diagram: null }))
    await next_tick()
    reveal_when_drawn()
  })
</script>

<template>
  <section
    id="vault-about"
    data-page
    itemscope
    itemtype="https://realness.online/about"
    lang="en">
    <about-tabs tab="vault" />
    <header>
      <h1>Vault</h1>
      <p itemprop="description">
        Your notes, your projects, and a chat that reads them. Yours alone until
        you share it.
      </p>
      <nav aria-label="Vault">
        <router-link id="open-vault" to="/vault">Open your vault</router-link>
        <router-link to="/vault/docs">Docs</router-link>
      </nav>
    </header>
    <section v-if="shared.length" aria-labelledby="shared-title">
      <h2 id="shared-title">Projects people share</h2>
      <div class="covers">
        <plan-cover v-for="plan in shared" :key="plan.path" :plan="plan" />
      </div>
    </section>
    <dl class="inside">
      <dt>Notes</dt>
      <dd>Markdown, in your own folder, on every device.</dd>
      <dt>Chat</dt>
      <dd>Reads your notes, writes new ones, and says what it did.</dd>
      <dt>Projects</dt>
      <dd>Steps and their order. You decide at each gate.</dd>
      <dt>Organizations</dt>
      <dd>Shared folders. Chat reads them where they live.</dd>
    </dl>
  </section>
</template>

<style lang="stylus">
  section#vault-about[data-page] {
    margin: 0 auto;
    padding: 0 base-line;
    max-width: support-page-width;
    & > header {
      flex-direction: column;
      align-items: center;
      gap: base-line * 0.5;
      text-align: center;
      & > h1 {
        margin-block-start: 0;
        color: var(--emphasis);
      }
      & > nav {
        display: flex;
        justify-content: center;
        gap: base-line;
        align-items: baseline;
        & > a {
          color: var(--accent);
          padding-block: base-line * 0.25;
        }
        & > #open-vault {
          color: var(--emphasis);
          border-block-end: 2px solid var(--emphasis);
          text-decoration: none;
        }
      }
    }
    & > section > h2 {
      color: var(--emphasis);
    }
    & > section > .covers {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: base-line;
    }
    & > dl.inside {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: base-line * 0.5 base-line;
      margin-block: base-line * 2;
      & > dt {
        color: var(--emphasis);
      }
      & > dd {
        margin: 0;
      }
    }
  }
</style>
