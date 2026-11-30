<script setup>
  import { current_user } from '@/utils/serverless'
  import { PACKS, start_checkout } from '@/utils/model-pay'
  import { ref } from 'vue'

  defineOptions({ name: 'AsBuyCredit' })

  const opening = ref(0)
  const error = ref('')

  const buy = async amount => {
    if (!current_user.value) return window.location.assign('/sign-on?next=/pay')
    opening.value = amount
    error.value = ''
    try {
      window.location.assign(
        await start_checkout(await current_user.value.getIdToken(), amount)
      )
    } catch (thrown) {
      error.value = thrown.message
      opening.value = 0
    }
  }
</script>

<template>
  <menu data-buy-credit>
    <li v-for="amount in PACKS" :key="amount">
      <button
        type="button"
        :value="amount"
        :disabled="opening > 0"
        :aria-busy="opening === amount || undefined"
        @click="buy(amount)">
        {{ opening === amount ? 'Opening checkout' : `Buy $${amount}` }}
      </button>
    </li>
  </menu>
  <p v-if="error" role="alert">{{ error }}</p>
</template>

<style lang="stylus">
  menu[data-buy-credit] {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: base-line * 0.5;
    margin: 0;
    padding: 0;
    list-style: none;

    & button {
      min-block-size: base-line * 2;
      padding: base-line * 0.25 base-line;
      font-size: base-line;
      color: var(--accent);
      background: none;
      border: 1px solid var(--accent);
      border-radius: base-line;
      cursor: pointer;

      &[value='20'] {
        color: var(--black-dark, inherit);
        background-color: var(--accent);
      }

      &:disabled {
        opacity: 0.6;
        cursor: progress;
      }
    }
  }
</style>
