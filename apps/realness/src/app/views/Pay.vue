<script setup>
  import AsBuyCredit from '@/components/pay/as-buy-credit.vue'
  import { current_user } from '@/utils/serverless'
  import { get_limit } from '@/utils/model-pay'
  import { onMounted as on_mounted, ref, watch } from 'vue'

  defineOptions({ name: 'Pay' })

  const POLL_MS = 2000
  const POLL_TRIES = 15

  const just_paid = new URLSearchParams(window.location.search).has('paid')
  const status = ref(/** @type {any} */ (null))

  const read = async () => get_limit(await current_user.value.getIdToken())

  const wait_for_pack = async (tries, before) => {
    if (!just_paid || tries >= POLL_TRIES) return
    if ((status.value?.paid?.left ?? 0) > before) return
    await new Promise(done => {
      setTimeout(done, POLL_MS)
    })
    status.value = await read()
    await wait_for_pack(tries + 1, before)
  }

  const load = async () => {
    if (!current_user.value) return
    try {
      status.value = await read()
      await wait_for_pack(0, status.value?.paid?.left ?? 0)
    } catch {
      status.value = null
    }
  }

  const dollars = value => `$${value.toFixed(2)}`

  watch(current_user, load)
  on_mounted(load)
</script>

<template>
  <section id="pay" data-page>
    <article>
      <header>
        <h1>AI credit</h1>
      </header>
      <p v-if="status?.paid">
        <data :value="status.paid.left">{{ dollars(status.paid.left) }}</data>
        <small>left</small>
      </p>
      <p>Chat and image work run on credit. Add as much as you need.</p>
      <p v-if="just_paid" role="status">
        Payment received. Adding your credit.
      </p>
      <as-buy-credit />
    </article>
  </section>
</template>

<style lang="stylus">
  section#pay[data-page] {
    box-sizing: border-box;
    width: 100%;
    max-width: none;
    margin: 0;
    padding: base-line * 2 base-line base-line * 4;

    & > article {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: base-line;
      max-width: base-line * 20;
      margin-inline: auto;
      text-align: center;

      & > header {
        & > h1 {
          margin: 0;
          color: var(--accent);
        }

        & > p {
          margin: 0;
        }
      }

      & > p {
        margin: 0;

        & > data {
          font-size: base-line * 3;
          line-height: 1;
          font-weight: 300;
          color: var(--accent);
        }
      }

      & > p[role='alert'] {
        color: var(--red, inherit);
      }
    }
  }
</style>
