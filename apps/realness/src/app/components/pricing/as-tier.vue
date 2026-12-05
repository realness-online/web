<script setup>
  defineOptions({ name: 'AsTier' })

  defineProps({ slug: { type: String, required: true } })
</script>

<template>
  <article data-tier>
    <template v-if="slug === 'endorse'">
      <h2>Endorse</h2>
      <p>For anyone making posters on the web.</p>
      <ul>
        <li>
          <strong>Photo to poster</strong>
          <p>
            Camera, paste, or pick an image. Vector layers stay on your device.
          </p>
        </li>
        <li>
          <strong>Mosaics</strong>
          <p>Transparent cutouts from contrast in your photo.</p>
        </li>
        <li>
          <strong>Shadow layers</strong>
          <p>Gradients and strokes across eighteen colors per image.</p>
        </li>
        <li>
          <strong>Export</strong>
          <p>SVG, 4K PNG, layered PSD, video, or GLB.</p>
        </li>
        <li>
          <strong>Thoughts feed</strong>
          <p>Everyone's posters and statements, together.</p>
        </li>
        <li>
          <strong>Talk off-app</strong>
          <p>
            Your number lets people reach you in the messenger you already use.
          </p>
        </li>
        <li>
          <strong>Commercial use</strong>
          <p>Use posters in client and commercial work.</p>
        </li>
      </ul>
      <menu>
        <sponsor-cta buy_button_id="buy_btn_0TTXvPANizuvdTZsWfCGhEHG" />
      </menu>
    </template>
    <template v-else-if="slug === 'teams'">
      <h2>Teams</h2>
      <p>Design studios, consultants, families; intimate creative work.</p>
      <ul>
        <li>
          <strong>Your Realness</strong>
          <p>Run an instance for your studio, family, or circle.</p>
        </li>
        <li>
          <strong>One community</strong>
          <p>One moderator with clear responsibility.</p>
        </li>
        <li>
          <strong>Local posters</strong>
          <p>
            Members create art on their device; The philosophy is client first.
            Realness is reliable and efficient to serve.
          </p>
        </li>
        <li>
          <strong>Shared tools</strong>
          <p>Thoughts, statements, and people you can reach by phone.</p>
        </li>
        <li>
          <strong>Talk off-app</strong>
          <p>
            Members keep talking in messengers they already use. Your instance
            is for presence.
          </p>
        </li>
        <li>
          <strong>Never per-seat</strong>
          <p>One price for the group, however many log in.</p>
        </li>
      </ul>
      <menu>
        <sponsor-cta buy_button_id="buy_btn_0ToWtGANizuvdTZsdZR8DZkz" />
      </menu>
      <menu aria-label="Actions">
        <a href="https://github.com/realness-online/web" rel="external">
          Contact us
        </a>
      </menu>
    </template>
    <template v-else>
      <h2>Organizations</h2>
      <p>For companies and institutions running Realness at scale.</p>
      <ul>
        <li>
          <strong>Many communities</strong>
          <p>Run Realness across teams and institutions.</p>
        </li>
        <li>
          <strong>Governance</strong>
          <p>Moderation that scales with your organization.</p>
        </li>
        <li>
          <strong>Same workflow</strong>
          <p>Posters, exports, and shortcuts for every member.</p>
        </li>
        <li>
          <strong>Talk off-app</strong>
          <p>
            People connect by phone and keep talking in messengers they already
            use.
          </p>
        </li>
        <li>
          <strong>Scale hosting</strong>
          <p>Capacity for distributed orgs and large groups.</p>
        </li>
        <li>
          <strong>Never per-seat</strong>
          <p>One price for the organization, not headcount.</p>
        </li>
      </ul>
      <menu>
        <sponsor-cta buy_button_id="buy_btn_0ToWseANizuvdTZsaqi4BZws" />
      </menu>
      <menu aria-label="Actions">
        <a href="https://github.com/realness-online/web" rel="external">
          Contact us
        </a>
      </menu>
    </template>
  </article>
</template>

<style lang="stylus">
  article[data-tier] {
    display: flex;
    flex-direction: column;
    padding: base-line;
    border: round((base-line * 0.1), 2) solid var(--accent);
    border-radius: base-line * 0.5;
    background-color: var(--surface);
    box-sizing: border-box;

    & > h2 {
      margin-top: 0;
      color: var(--accent);
      font-size: larger;
    }

    & > h2 + p {
      line-height: 1.45;
    }

    & > ul {
      list-style: none;
      margin-bottom: base-line;

      & > li {
        margin-bottom: base-line;
        padding-left: base-line;
        position: relative;
        line-height: 1.4;

        &::before {
          content: '';
          position: absolute;
          left: 0;
          top: 0.4em;
          width: base-line * 0.35;
          height: base-line * 0.35;
          border-radius: 50%;
          background-color: var(--accent);
        }

        & > strong {
          display: block;
          color: var(--accent);
        }

        & > p {
          margin: 0;
          font-size: 0.9em;
          opacity: 0.88;
          line-height: 1.4;
        }
      }
    }

    & > menu {
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: 223px;
    }

    & > menu[aria-label='Actions'] {
      gap: base-line * 0.5;
      margin-top: base-line;

      & > button,
      & > a {
        flex: 1;
        display: block;
        text-align: center;
        padding: base-line;
        border-radius: base-line * 0.33;
        font-weight: bold;
        text-decoration: none;
        font: inherit;
        cursor: pointer;
      }

      & > button {
        border: round((base-line * 0.1), 2) solid var(--emphasis);
        background: none;
        color: var(--emphasis);

        &:hover,
        &:focus-visible {
          background: var(--emphasis);
          color: var(--contrast);
        }
      }

      & > a {
        border: round((base-line * 0.1), 2) solid var(--accent);
        color: var(--accent);
        box-sizing: border-box;

        &:hover,
        &:focus-visible {
          background-color: unquote('color-mix(in srgb, var(--accent) 12%, transparent)');
        }
      }
    }
  }
</style>
