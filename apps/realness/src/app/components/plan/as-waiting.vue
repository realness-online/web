<template>
  <section v-if="changes.length" aria-label="Waiting">
    <h2>Waiting · {{ changes.length }}</h2>
    <details
      v-for="change in changes"
      :key="change.path + change.at"
      @toggle="look(change, $event)">
      <summary>
        <code>{{ change.path }}</code>
        <span>{{ change.action }} from {{ change.actor }}</span>
        <time :datetime="change.at">{{ when(change.at) }}</time>
      </summary>
      <pre v-if="shown[change.held]">{{ shown[change.held] }}</pre>
      <menu>
        <li>
          <button type="button" @click="verdict(change, 'approve')">
            Approve
          </button>
        </li>
        <li>
          <button type="button" @click="verdict(change, 'reject')">
            Reject
          </button>
        </li>
      </menu>
    </details>
    <p v-if="error" role="status">{{ error }}</p>
  </section>
</template>

<script setup>
  import { onMounted as mounted, reactive, ref } from 'vue'
  import { settled_token } from '@/utils/settled-user'
  import {
    announce_count,
    decide,
    held_text,
    load_waiting
  } from '@/utils/waiting'

  /** @type {import('vue').Ref<Record<string, string>[]>} */
  const changes = ref([])
  /** @type {Record<string, string>} */
  const shown = reactive({})
  const error = ref('')

  const when = at => new Date(at).toLocaleString()

  const load = async () => {
    changes.value = await load_waiting(await settled_token(), localStorage.me)
    announce_count(changes.value.length)
  }

  const look = async (change, event) => {
    if (!event.target.open || shown[change.held]) return
    shown[change.held] = await held_text(await settled_token(), change)
  }

  const verdict = async (change, chosen) => {
    error.value = ''
    const taken = await decide(await settled_token(), chosen, change)
    if (!taken) error.value = `${change.path} could not be decided.`
    await load()
  }

  mounted(load)
  defineExpose({ load })
</script>
