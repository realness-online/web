<script setup>
  /** @typedef {import('@/types').Id} Id */
  import AsAvatarLive from '@/components/posters/as-avatar-live'
  import { ref, watch } from 'vue'
  import { base_image } from '@/use/base-poster'

  const props = defineProps({
    itemid: {
      type: String,
      required: true
    },
    tabable: {
      type: Boolean,
      default: false
    },
    label: {
      type: String,
      default: 'Avatar'
    }
  })
  const emit = defineEmits(['show', 'click'])

  const image = ref('')
  const failed = ref(false)

  watch(
    () => props.itemid,
    async (id, _, on_cleanup) => {
      let current = true
      on_cleanup(() => {
        current = false
      })
      image.value = ''
      failed.value = false
      if (!id) return
      try {
        const url = await base_image(/** @type {Id} */ (id))
        if (current) image.value = url
      } catch (error) {
        console.warn('[as-avatar] drawing the old way', id, error)
        if (current) failed.value = true
      }
    },
    { immediate: true }
  )
</script>

<template>
  <as-avatar-live
    v-if="failed"
    :itemid="itemid"
    :tabable="tabable"
    :label="label"
    @show="emit('show', $event)"
    @click="emit('click', $event)" />
  <svg
    v-else
    role="img"
    :aria-label="label"
    :tabindex="tabable ? 0 : undefined"
    data-avatar
    @click="emit('click', $event)">
    <image
      v-if="image"
      :href="image"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid slice" />
  </svg>
</template>
