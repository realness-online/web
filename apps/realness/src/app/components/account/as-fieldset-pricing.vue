<script setup>
  defineOptions({ name: 'AsFieldsetPricing' })

  const tiers = [
    {
      to: '/pricing/endorse',
      name: 'Endorse',
      what: 'Make your posters, and back the work'
    },
    {
      to: '/pricing/teams',
      name: 'Teams',
      what: 'One Realness for your church, shop, or hall'
    },
    {
      to: '/pricing/enterprise',
      name: 'Organizations',
      what: 'Realness for every group you serve'
    }
  ]
</script>

<template>
  <fieldset data-preference data-pricing>
    <div>
      <h4 data-labeled>Sponsor Realness</h4>
      <router-link to="/prints" data-prints>Prints</router-link>
      <p>Realness stays open because people back it.</p>
    </div>
    <ul aria-label="Sponsorship tiers">
      <li v-for="tier in tiers" :key="tier.to">
        <router-link :to="tier.to">
          <strong>{{ tier.name }}</strong>
          <span>{{ tier.what }}</span>
        </router-link>
      </li>
    </ul>
  </fieldset>
</template>

<style lang="stylus">
  fieldset[data-preference][data-pricing] {
    & > div {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      & > p {
        grid-column: 1 / -1;
      }

      & > p {
        margin: base-line * 0.25 0 0;
        opacity: 0.8;
      }

      & > a[data-prints] {
        display: inline-block;
        padding: base-line * 0.125 base-line * 0.5;
        font-size: smaller;
        color: var(--accent);
        text-decoration: none;
        border: 1px solid var(--accent);
        border-radius: base-line;
      }
    }

    & > ul[aria-label='Sponsorship tiers'] {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(base-line * 7, 1fr));
      gap: base-line * 0.5;
      margin: base-line * 0.5 0 0;
      padding: 0;
      list-style: none;

      & > li > a {
        display: flex;
        flex-direction: column;
        gap: base-line * 0.125;
        block-size: 100%;
        box-sizing: border-box;
        padding: base-line * 0.5 base-line * 0.65;
        border: round((base-line * 0.1), 2) solid var(--accent);
        border-radius: base-line * 0.33;
        color: inherit;
        text-decoration: none;
        transition: background-color var(--duration-reveal, 0.2s) ease;

        & > strong {
          color: var(--accent);
        }

        & > span {
          font-size: smaller;
          opacity: 0.8;
        }

        &:hover,
        &:focus-visible {
          background-color: unquote('color-mix(in srgb, var(--accent) 12%, transparent)');
        }
      }
    }
  }
</style>
