<script setup>
  import AsBuyCredit from '@/components/pay/as-buy-credit.vue'
  import { settled_token } from '@/utils/settled-user'
  import { get_limit } from '@/utils/model-pay'
  import { onMounted as mounted, ref } from 'vue'

  defineOptions({ name: 'AsFieldsetCredit' })

  const left = ref(/** @type {number | null} */ (null))
  const unread = ref(false)

  mounted(async () => {
    try {
      const status = await get_limit(await settled_token())
      left.value = status?.paid?.left ?? 0
    } catch {
      unread.value = true
    }
  })
</script>

<template>
  <fieldset data-preference data-credit>
    <div>
      <h4>Credit</h4>
      <p v-if="left !== null">
        <data :value="left">${{ left.toFixed(2) }}</data> left
      </p>
      <p v-else-if="unread">Balance unavailable</p>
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
