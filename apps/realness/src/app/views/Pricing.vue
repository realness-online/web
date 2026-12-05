<script setup>
  import { computed, ref, watch } from 'vue'
  import { useRoute as use_route, useRouter as use_router } from 'vue-router'
  import AsTier from '@/components/pricing/as-tier.vue'
  import SponsorCta from '@/components/sponsor/cta'

  defineOptions({ name: 'Pricing' })

  const route = use_route()
  const router = use_router()

  const tier_slugs = ['endorse', 'teams', 'enterprise']

  const slug_index = slug => tier_slugs.indexOf(slug)
  const active_index = ref(0)
  const active_slug = computed(() => tier_slugs[active_index.value])

  const sync_from_route = () => {
    const slug = route?.params?.tier
    const index = slug ? slug_index(slug) : -1
    active_index.value = index === -1 ? 0 : index
  }
  sync_from_route()
  watch(() => route?.params?.tier, sync_from_route)

  const go_to = index => {
    const wrapped = (index + tier_slugs.length) % tier_slugs.length
    active_index.value = wrapped
    const slug = tier_slugs[wrapped]
    if (route?.params?.tier !== slug && router)
      router.replace(`/pricing/${slug}`)
  }
  const next = () => go_to(active_index.value + 1)
  const prev = () => go_to(active_index.value - 1)

  let touch_start = null
  const on_touch_start = event => {
    const [touch] = event.changedTouches
    touch_start = touch ? { x: touch.clientX, y: touch.clientY } : null
  }
  const on_touch_end = event => {
    if (touch_start === null) return
    const [touch] = event.changedTouches
    const delta_x = touch.clientX - touch_start.x
    const delta_y = touch.clientY - touch_start.y
    touch_start = null
    const THRESHOLD = 40
    if (Math.abs(delta_x) <= Math.abs(delta_y)) return
    if (delta_x > THRESHOLD) prev()
    else if (delta_x < -THRESHOLD) next()
  }
</script>

<template>
  <section
    id="pricing"
    data-page
    @touchstart.passive="on_touch_start"
    @touchend.passive="on_touch_end">
    <article>
      <header>
        <h1>Pricing</h1>
        <p>Realness is free to use — but it has a price.</p>
      </header>

      <nav aria-label="Pricing tiers">
        <router-link
          to="/pricing/endorse"
          :aria-current="active_slug === 'endorse' ? 'page' : undefined">
          Endorse
        </router-link>
        <router-link
          to="/pricing/teams"
          :aria-current="active_slug === 'teams' ? 'page' : undefined">
          Teams
        </router-link>
        <router-link
          to="/pricing/enterprise"
          :aria-current="active_slug === 'enterprise' ? 'page' : undefined">
          Organizations
        </router-link>
      </nav>

      <section aria-label="Tier carousel">
        <transition name="slide" mode="out-in">
          <as-tier :key="active_slug" :slug="active_slug" />
        </transition>
      </section>
    </article>
  </section>
</template>

<style lang="stylus">
  section#pricing[data-page] {
    width: 100%;
    max-width: none;
    margin: 0;
    box-sizing: border-box;
    padding-inline: base-line;
    padding-bottom: base-line * 4;

    & > article {
      max-width: base-line * 28;
      margin-inline: auto;

      & > header {
        display: block;
        text-align: center;
        margin-bottom: base-line * 1.5;

        & > h1 {
          margin-top: 0;
          color: var(--accent);
        }

        & > p {
          margin: 0;
          max-width: base-line * 22;
          margin-inline: auto;
        }
      }

      & > nav[aria-label='Pricing tiers'] {
        display: flex;
        justify-content: center;
        flex-wrap: wrap;
        gap: base-line * 0.5;
        margin-bottom: base-line * 1.5;

        & > a {
          padding: 0 base-line * 0.75;
          border-radius: base-line * 0.33;
          color: var(--accent);
          text-decoration: none;
          font-weight: bold;
          border: round((base-line * 0.1), 2) solid transparent;
          opacity: 0.7;

          &:hover,
          &:focus-visible {
            opacity: 1;
            border-color: var(--accent);
          }

          &[aria-current] {
            opacity: 1;
            background-color: unquote('color-mix(in srgb, var(--accent) 12%, transparent)');
            border-color: var(--accent);
          }
        }
      }

      & > section[aria-label='Tier carousel'] {
        touch-action: pan-y;
      }
    }
  }

  .slide-enter-active {
    transition: opacity 0.22s var(--ease-drift-out, ease), transform 0.22s var(--ease-drift-out, ease);
  }
  .slide-leave-active {
    transition: opacity 0.16s var(--ease-drift-out, ease), transform 0.16s var(--ease-drift-out, ease);
  }
  .slide-enter-from {
    transform: translateX(1.5rem);
    opacity: 0;
  }
  .slide-leave-to {
    transform: translateX(-1.5rem);
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .slide-enter-from,
    .slide-leave-to {
      transform: none;
    }
  }
</style>
