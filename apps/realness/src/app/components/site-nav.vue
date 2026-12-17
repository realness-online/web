<script setup>
  import LogoAsLink from '@/components/logo-as-link'
  import AsChatToggle from '@/components/chat/as-chat-toggle.vue'
  import Icon from '@/components/icon.vue'
  import AsAvatar from '@/components/posters/as-avatar'
  import { computed, ref } from 'vue'
  import { useRoute as use_route } from 'vue-router'
  import { current_user, me } from '@/utils/serverless'
  import { advanced } from '@/utils/preference'

  const route = use_route()
  /** The vault's side of the app: plans, chat, the terminal, articles, artifacts. */
  const VAULT = ['/vault', '/terminal', '/blog', '/artifacts']
  const vault_current = computed(() =>
    VAULT.some(
      root => route?.path === root || route?.path?.startsWith(`${root}/`)
    )
  )
  const account_label = computed(
    () => (current_user.value && me.value?.name) || 'Account'
  )

  const avatar = computed(() => (current_user.value && me.value?.avatar) || '')

  const from_blog = ref('')
  if (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('from') === 'blog'
  )
    from_blog.value = document.referrer || history.state?.back || ''

  const version = import.meta.env.PACKAGE_VERSION ?? ''
  const version_parts = version.split('.')

  const starts = root =>
    route?.path === root || route?.path?.startsWith(`${root}/`)
  /** Every page shows the same links, folded behind one menu. */
  const links = computed(() => [
    {
      name: 'Vault',
      to: '/vault',
      icon: 'vault',
      current:
        route?.path === '/vault' || Boolean(route?.path?.startsWith('/vault/+'))
    },
    ...(current_user.value
      ? [
          {
            name: 'Dashboard',
            to: '/vault/dashboard',
            current: starts('/vault/dashboard')
          }
        ]
      : []),
    ...(advanced.value
      ? [
          {
            name: 'Terminal',
            to: '/terminal',
            icon: 'terminal',
            current: starts('/terminal')
          }
        ]
      : []),
    {
      name: 'About',
      to: vault_current.value ? '/vault/about' : '/about',
      current: starts('/about') || starts('/vault/about')
    },
    { name: 'Legal', to: '/terms', current: starts('/terms') }
  ])
  const more = computed(() =>
    links.value.filter(link => ['About', 'Legal'].includes(link.name))
  )
  const close_more = () => document.getElementById('site-more')?.hidePopover()
</script>

<template>
  <nav
    itemscope
    itemtype="https://schema.org/SiteNavigationElement"
    aria-label="Site">
    <as-chat-toggle v-if="current_user" />
    <menu>
      <router-link
        v-for="link in links"
        :key="link.to"
        itemprop="url"
        :to="link.to"
        replace
        :aria-current="link.current ? 'page' : undefined"
        :aria-label="link.icon ? link.name : undefined"
        :title="link.icon ? link.name : undefined"
        ><icon v-if="link.icon" :name="link.icon" /><template v-else>{{
          link.name
        }}</template></router-link
      >
      <button
        type="button"
        popovertarget="site-more"
        aria-label="More"
        title="More">
        …
      </button>
      <menu id="site-more" popover>
        <router-link
          v-for="link in more"
          :key="link.to"
          :to="link.to"
          replace
          :aria-current="link.current ? 'page' : undefined"
          @click="close_more"
          >{{ link.name }}</router-link
        >
      </menu>
    </menu>
    <span data-identity>
      <a v-if="from_blog" :href="from_blog">←</a>
      <router-link
        id="account"
        itemprop="url"
        to="/account"
        replace
        :aria-label="account_label"
        :title="account_label">
        <as-avatar v-if="avatar" :itemid="avatar" />
        <icon v-else name="silhouette" />
      </router-link>
      <logo-as-link />
      <router-link
        id="about"
        :to="vault_current ? '/vault/docs' : '/docs'"
        aria-label="Docs"
        title="Docs">
        <span>{{ version_parts[0] }}</span>
        <span>?</span>
        <span>{{ version_parts[1] }}</span>
        <span>{{ version_parts[2] }}</span>
      </router-link>
    </span>
  </nav>
</template>

<style>
  nav[itemtype$='/SiteNavigationElement'] {
    width: 100%;
    box-sizing: border-box;
    block-size: calc(env(safe-area-inset-top, 0px) + var(--header-size));
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: var(--base-line);
    padding: var(--base-line);
    padding-top: calc(env(safe-area-inset-top, 0px) + var(--base-line));

    menu {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: calc(var(--base-line) * 0.5) var(--base-line);
      list-style: none;

      & > a[href='/terms'] {
        font-size: smaller;
      }

      & > button {
        display: none;
        background: none;
        border: none;
        padding: 0;
        color: var(--accent);
        font-size: calc(var(--base-line) * 1.33);
        line-height: 1;
        cursor: pointer;
      }

      & > menu[popover] {
        margin: 0;
        inset: auto;
        top: calc(env(safe-area-inset-top, 0px) + var(--header-size));
        left: var(--base-line);
        padding: var(--base-line);
        flex-direction: column;
        align-items: flex-start;
        gap: var(--base-line);
        background: var(--background);
        border: 1px solid var(--accent);
        border-radius: calc(var(--base-line) * 0.5);

        &:not(:popover-open) {
          display: none;
        }
      }
    }

    span[data-identity] {
      display: inline-flex;
      align-items: center;
      margin-inline-start: auto;
      gap: var(--base-line);
    }

    a {
      color: var(--accent);
      text-decoration: none;

      &:hover {
        color: var(--emphasis);
      }

      &.router-link-active,
      &[aria-current='page'] {
        color: var(--emphasis);
      }
    }

    & > span[data-identity] > a#account {
      display: inline-flex;
      & > svg {
        width: calc(var(--base-line) * 1.33);
        height: calc(var(--base-line) * 1.33);
        min-height: inherit;
        border-radius: calc(var(--base-line) * 1.33);
        fill: currentColor;
      }
    }

    & > span[data-identity] > a#about {
      font-weight: bold;
      font-size: calc(var(--base-line) * 1.44);
      -webkit-user-select: none;
      user-select: none;
      display: grid;
      grid-template-columns: auto auto auto;
      grid-template-rows: auto auto;
      align-items: baseline;
      & > span {
        font-size: 0.266em;
        vertical-align: sub;
        opacity: 0.67;
        transition-property: opacity, color;
        transition-timing-function: ease;
        transition-duration: 0.66s;
        @media (prefers-reduced-motion: reduce) {
          transition-duration: 0.01ms;
        }
      }
      & > span:first-child {
        grid-column: 1;
        grid-row: 1;
        margin-right: 0.1em;
        margin-left: calc(var(--base-line) * -0.25);
      }
      & > span:nth-child(2) {
        grid-column: 2;
        grid-row: 1;
        font-size: 1em;
        opacity: 1;
        transform: scale(1);
        transition-property: transform, color;
        transition-timing-function: cubic-bezier(0.34, 1.45, 0.64, 1);
        transition-duration: 0.66s;
        @media (prefers-reduced-motion: reduce) {
          transition-duration: 0.01ms;
        }
      }
      & > span:nth-child(3) {
        grid-column: 2;
        grid-row: 2;
        justify-self: center;
        transform: translateY(calc(var(--base-line) * -0.25));
      }
      & > span:last-child {
        grid-column: 3;
        grid-row: 1;
        margin-left: 0.1em;
        margin-right: calc(var(--base-line) * -0.25);
      }
      @media (hover: hover) and (pointer: fine) {
        &:hover {
          color: var(--accent);
          & > span:nth-child(2) {
            color: var(--emphasis);
            transform: scale(1.15);
            @media (prefers-reduced-motion: reduce) {
              transform: scale(1);
            }
          }
          & > span:not(:nth-child(2)) {
            opacity: 0.3;
          }
        }
      }
    }
  }

  @media (max-width: 40rem) {
    nav[itemtype$='/SiteNavigationElement'] {
      gap: calc(var(--base-line) * 0.5);

      menu {
        flex-wrap: nowrap;
      }

      & > menu > a[href='/terms'],
      & > menu > a[href$='/about'] {
        display: none;
      }

      & > menu > button {
        display: block;
      }
    }
  }
</style>
