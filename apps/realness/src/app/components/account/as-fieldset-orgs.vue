<script setup>
  import { settled_token } from '@/utils/settled-user'
  import { default_country, parse_phone } from '@/utils/phone'
  import { ref, onMounted as mounted } from 'vue'

  defineOptions({ name: 'AsFieldsetOrgs' })

  /** @type {import('vue').Ref<{ name: string, title?: string, short?: string, url?: string, logo?: string, people?: { name: string, phone: string, role: string }[] }[]>} */
  const orgs = ref([])

  /** `(862) 253-5338` at home, `+44 20 7946 0958` abroad. */
  const shown = phone => {
    const parsed = parse_phone(phone, default_country)
    if (!parsed?.isValid()) return phone
    return parsed.country === default_country
      ? parsed.formatNational()
      : parsed.formatInternational()
  }

  /** `+share-more-stories` reads as `Share More Stories`. */
  const titled = name =>
    name
      .replace(/^\+/, '')
      .split('-')
      .map(word => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')

  /** The page's name, unless it is only the folder name. */
  const title_of = org =>
    org.title && org.title !== org.name ? org.title : titled(org.name)

  /** The org's logo, else its website's icon. */
  const logo_of = org =>
    org.logo ?? (org.url ? new URL('/favicon.ico', org.url).href : undefined)

  const load = async () => {
    const token = await settled_token()
    const response = await fetch('/v1/orgs', {
      headers: { authorization: `Bearer ${token}` }
    })
    if (!response.ok) return
    orgs.value = (await response.json()).orgs
  }

  mounted(load)
</script>

<template>
  <fieldset v-if="orgs.length" id="orgs" data-preference>
    <div>
      <h4 data-labeled>Organizations</h4>
    </div>
    <article
      v-for="org in orgs"
      :key="org.name"
      itemscope
      itemtype="https://schema.org/Organization">
      <header>
        <img v-if="logo_of(org)" itemprop="logo" :src="logo_of(org)" alt="" />
        <h5 itemprop="name" :title="org.name">{{ title_of(org) }}</h5>
        <abbr v-if="org.short" itemprop="alternateName" :title="title_of(org)">
          {{ org.short }}
        </abbr>
      </header>
      <ul>
        <li
          v-for="person in org.people"
          :key="person.phone"
          :itemprop="person.role"
          itemscope
          itemtype="https://schema.org/Person">
          <span v-if="person.name" itemprop="name">{{ person.name }}</span>
          <data itemprop="telephone" :value="person.phone">
            {{ shown(person.phone) }}
          </data>
        </li>
      </ul>
    </article>
  </fieldset>
</template>

<style>
  fieldset#orgs {
    & > div {
      margin-block-end: calc(var(--base-line) * 0.5);

      & > h4 {
        margin-block: 0;
      }
    }

    & > article {
      margin-block: 0 var(--base-line);

      &:last-child {
        margin-block-end: 0;
      }

      & > header {
        display: flex;
        align-items: center;
        gap: calc(var(--base-line) * 0.5);

        & > img {
          width: var(--base-line);
          height: var(--base-line);
        }

        & > h5 {
          margin: 0;
        }
      }

      & > ul {
        list-style: none;
        padding: 0;

        & > li {
          display: flex;
          gap: calc(var(--base-line) * 0.5);

          &[itemprop='founder'] {
            color: var(--accent);
          }
        }
      }
    }
  }
</style>
