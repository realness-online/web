<script setup>
  import AboutTabs from '@/components/about-tabs.vue'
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
        Where your work lives. Your notes, your plans, and an agent that works
        for you, in your own folder.
      </p>
    </header>
    <article>
      <section>
        <h2>Your notes</h2>
        <p>
          A folder of notes in Markdown. It syncs to your devices and to your
          own computer in the cloud. Only you can read it until you share it.
        </p>
      </section>
      <section>
        <h2>Chat</h2>
        <p>
          An agent that reads your notes, answers from them, and writes new ones
          when you ask. It tells you what it did.
        </p>
      </section>
      <section>
        <h2>Plans</h2>
        <p>
          Large work becomes a plan: steps, and the order they go in. The agent
          proposes, and you decide at each gate.
        </p>
      </section>
      <section>
        <h2>Organizations</h2>
        <p>
          Shared folders for a family, a business, or a client. Members read and
          write together. Chat searches them where they live.
        </p>
      </section>
      <p>
        <router-link to="/vault">Open your vault</router-link>
        ·
        <router-link to="/vault/docs">Read the Vault docs</router-link>
      </p>
    </article>
  </section>
</template>

<style lang="stylus">
  section#vault-about[data-page] {
    margin: 0 auto;
    padding: 0 base-line;
    max-width: support-page-width;
    & > header {
      text-align: center;
      & > h1 {
        margin-block-start: 0;
        color: var(--emphasis);
      }
    }
    & > article > section > h2 {
      color: var(--emphasis);
    }
  }
</style>
