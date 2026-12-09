<script setup>
  import AsSignOn from '@/components/profile/as-sign-on'
  import { after_sign_on } from '@/utils/after-sign-on'
  import { cli_request, hand_off } from '@/utils/cli-hand-off'
  import { current_user, me } from '@/utils/serverless'
  import { valid_name } from '@/utils/valid-name'
  import { computed, ref } from 'vue'
  import { useRoute as use_route, useRouter as use_router } from 'vue-router'

  defineOptions({ name: 'SignOn' })

  const route = use_route()
  const router = use_router()

  const cli = computed(() => cli_request(route.query))
  const signed_on = computed(
    () => !!current_user.value && valid_name(me.value?.name)
  )
  const LENGTH_OF_CODE = 6
  const sending = ref(false)
  const typed = ref('')
  const mismatch = ref(false)
  /** s1: the typed code is the one the terminal shows. */
  const code_matches = computed(
    () => !!cli.value && typed.value === cli.value.code
  )

  const on_signed_in = () => {
    if (!cli.value) router.replace(after_sign_on(route.query))
  }

  /** s1: a full code that is not the terminal's says so as it is typed. */
  const on_typing = value => {
    typed.value = value.trim()
    mismatch.value =
      typed.value.length === LENGTH_OF_CODE && !code_matches.value
  }

  const on_send_to_terminal = () => {
    const user = current_user.value
    if (!cli.value || !user) return
    if (!code_matches.value) {
      mismatch.value = true
      return
    }
    sending.value = true
    hand_off(cli.value, {
      refresh_token: user.refreshToken,
      api_key: String(import.meta.env.VITE_API_KEY || '')
    })
  }
</script>

<template>
  <section id="signing-on" data-page>
    <div v-if="cli && signed_on" id="hand-off">
      <p>Your terminal shows a six-digit code. Type it here.</p>
      <label for="terminal-code">Code</label>
      <input
        id="terminal-code"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        :value="typed"
        @input="on_typing($event.target.value)" />
      <p v-if="mismatch" role="alert">
        That is not the code your terminal shows.
      </p>
      <button
        type="button"
        id="send-to-terminal"
        :disabled="sending || !code_matches"
        @click="on_send_to_terminal">
        Send this sign-in to my terminal
      </button>
    </div>
    <as-sign-on v-else @signed_in="on_signed_in" />
  </section>
</template>

<style>
  section#signing-on[data-page] {
    display: grid;
    place-items: center;
    min-height: calc(100svh - var(--base-line) * 10);
    padding-inline: var(--base-line);

    & > section#sign-on {
      width: min(calc(var(--base-line) * 22), 100%);
    }
  }
</style>
