<template>
  <header>
    <hgroup>
      <h1>
        <router-link to="/blog">{{ site.name }}</router-link>
      </h1>
      <p>{{ site.tagline }}</p>
    </hgroup>
  </header>
</template>

<script setup>
  import site from '../../../../blog/site.json'
</script>
