<script setup>
  import AsBuyCredit from '@/components/pay/as-buy-credit.vue'
  import { settled_token } from '@/utils/settled-user'
  import { clear_paid } from '@/utils/clear-paid'
  import { get_limit } from '@/utils/model-pay'
  import { onMounted as mounted, ref } from 'vue'

  defineOptions({ name: 'AsFieldsetCredit' })

  const POLL_MS = 2000
  const POLL_TRIES = 15

  const just_paid = new URLSearchParams(window.location.search).has('paid')
  const left = ref(/** @type {number | null} */ (null))
  const unread = ref('')
  const adding = ref(false)

  const read = async () => {
    const status = await get_limit(await settled_token())
    left.value = status?.paid?.left ?? 0
  }

  const wait_for_pack = async (tries, before) => {
    if (tries >= POLL_TRIES || /** @type {number} */ (left.value) > before)
      return
    await new Promise(done => {
      setTimeout(done, POLL_MS)
    })
    await read()
    await wait_for_pack(tries + 1, before)
  }

  mounted(async () => {
    try {
      await read()
      if (!just_paid) return
      adding.value = true
      await wait_for_pack(0, /** @type {number} */ (left.value))
    } catch (thrown) {
      unread.value = thrown.message
    } finally {
      adding.value = false
      clear_paid()
    }
  })
</script>

<template>
  <fieldset data-preference data-credit>
    <div>
      <h4>AI credit</h4>
      <p v-if="left !== null">
        <data :value="left">${{ left.toFixed(2) }}</data> to spend
      </p>
      <p v-else-if="unread" role="alert">{{ unread }}</p>
      <p v-if="adding" role="status">Payment received. Adding your credit.</p>
    </div>
    <as-buy-credit />
  </fieldset>
</template>

<style lang="stylus">
  fieldset[data-credit] {
    & > div > p {
      margin: 0;
      & > data {
        color: var(--accent);
      }
    }
    & > menu[data-buy-credit] {
      justify-content: flex-start;
      margin-block-start: base-line * 0.5;
      & button {
        min-block-size: auto;
        padding: base-line * 0.125 base-line * 0.5;
        font-size: smaller;
      }
    }
  }
</style>
