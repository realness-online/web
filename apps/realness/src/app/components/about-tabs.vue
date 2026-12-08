<script setup>
  defineProps({
    tab: { type: String, required: true }
  })
</script>

<template>
  <nav aria-label="Experiences">
    <router-link
      to="/about"
      :aria-current="tab === 'thoughts' ? 'page' : undefined"
      >Thoughts</router-link
    >
    <router-link
      to="/vault/about"
      :aria-current="tab === 'vault' ? 'page' : undefined"
      >Vault</router-link
    >
  </nav>
</template>

<style lang="stylus">
  nav[aria-label='Experiences'] {
    display: flex;
    justify-content: center;
    gap: base-line;
    padding-block: base-line;
    & > a {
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
</style>
