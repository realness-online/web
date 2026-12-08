<template>
  <header>
    <p>
      <router-link to="/blog" rel="home">{{ site.name }}</router-link>
      <small>{{ site.tagline }}</small>
    </p>
  </header>
</template>

<script setup>
  import site from '../../../../blog/site.json'
</script>

<style lang="stylus">
  main[data-blog] header > p > a {
    border: none;
  }
</style>
