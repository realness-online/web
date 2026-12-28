<script setup>
  import icon from '@/components/icon'
  import { auth } from '@/utils/serverless'
  import { Recaptcha, sign_in } from '@/utils/serverless-auth'
  import { check_phone_integrity as verify_phone_integrity } from '@/utils/phone-integrity'
  import { use_instance_capabilities } from '@/use/instance-capabilities'
  import { as_phone_number, use_me } from '@/use/people'
  import { SIGN_ON } from '#root/lib/sign-on-states.js'
  import {
    countries,
    default_country,
    phone_code,
    valid_phone,
    parse_phone,
    as_you_type
  } from '@/utils/phone'
  import {
    onMounted as mounted,
    ref,
    computed,
    nextTick as tick,
    watchEffect as watch_effect
  } from 'vue'

  const emit = defineEmits(['signed-on', 'working'])
  const { me } = use_me()
  const { phone_integrity, probe } = use_instance_capabilities()
  const mobile_number = ref('')
  const step = ref(SIGN_ON.states.loading)
  const to = next => {
    step.value = SIGN_ON.move(step.value, next)
  }
  const working = computed(() => !['phone', 'code'].includes(step.value))
  const show_mobile_input = computed(() => step.value === 'phone')
  const show_code = computed(() => step.value === 'code')
  const disabled_sign_in = ref(true)
  const code = ref(null)
  const human = ref(null)
  const authorizer = ref(null)
  const country_code = ref(default_country)
  const show_countries = ref(false)
  const integrity_message = ref('')

  const reset_integrity_message = () => {
    integrity_message.value = ''
  }

  const restore_phone_input = message => {
    integrity_message.value = message
    to('phone')
  }

  const country = computed(() =>
    countries.find(c => c.code === country_code.value)
  )

  const full_phone = computed(() => {
    const code = phone_code(country_code.value)
    return `+${code}${mobile_number.value}`
  })

  const mobile_display = computed(() => mobile_number.value || 'Mobile')

  const placeholder = computed(() =>
    country_code.value === default_country ? '(555) 555-5555' : null
  )

  const on_validate_mobile_number = () => {
    const is_valid =
      !!mobile_number.value && valid_phone(full_phone.value, country_code.value)
    disabled_sign_in.value = !is_valid
    return is_valid
  }

  const on_begin_authorization = async () => {
    reset_integrity_message()
    to('checking')

    await probe()
    if (phone_integrity.value) {
      const result = await verify_phone_integrity(full_phone.value)
      if (!result) {
        restore_phone_input(
          'Phone verification is unavailable. Try again in a moment.'
        )
        return
      }
      if (!result.allowed) {
        restore_phone_input(
          'Use a mobile number to sign in. Virtual and VoIP numbers are not accepted.'
        )
        return
      }
    }

    to('captcha')
    await tick()
    const captcha_element = document.getElementById('captcha')
    const theme = window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light'
    human.value = new Recaptcha(auth.value, captcha_element, {
      size: 'invisible',
      theme,
      callback: text_human_verify_code,
      'expired-callback': captcha_failed,
      'error-callback': captcha_failed
    })
    try {
      await human.value.verify()
    } catch {
      captcha_failed()
    }
  }

  const captcha_failed = () => {
    if (step.value !== 'captcha') return
    human.value?.clear?.()
    human.value = null
    restore_phone_input('We could not send a code. Try again.')
  }

  const text_human_verify_code = async () => {
    try {
      authorizer.value = await sign_in(
        auth.value,
        full_phone.value,
        human.value
      )
    } catch {
      captcha_failed()
      return
    }
    to('code')
    await tick()
    const verifier = document.querySelector('#verification-code')
    if (verifier) verifier.scrollIntoView(false)
  }

  const on_sign_in_with_code = async () => {
    reset_integrity_message()
    to('confirming')
    try {
      await authorizer.value.confirm(code.value)
      to('signed_on')
      emit('signed-on')
    } catch {
      to('code')
      integrity_message.value = 'That code was incorrect. Please try again.'
    }
  }

  const on_mobile_keypress = event => {
    const { key } = event
    if (key.match(/^\d$/) || (key === '+' && !mobile_number.value)) return
    event.preventDefault()
  }

  const parse_and_apply = (raw, fallback_country) => {
    const parsed = parse_phone(raw, fallback_country)
    if (!parsed?.nationalNumber) return
    if (parsed.country) country_code.value = parsed.country
    const formatter = new as_you_type(parsed.country || fallback_country)
    mobile_number.value = formatter.input(parsed.nationalNumber)
    on_validate_mobile_number()
  }

  const on_mobile_paste = event => {
    const past_text = event.clipboardData.getData('text/plain')
    parse_and_apply(past_text, country_code.value)
  }

  const on_input = () => {
    reset_integrity_message()
    const raw = mobile_number.value
    if (!raw) {
      on_validate_mobile_number()
      return
    }
    const parsed = parse_phone(raw, country_code.value)
    if (parsed?.isValid?.() && parsed.country && parsed.nationalNumber)
      parse_and_apply(raw, country_code.value)
    else {
      const formatter = new as_you_type(country_code.value)
      mobile_number.value = formatter.input(raw)
      on_validate_mobile_number()
    }
  }

  const on_code_keypress = event => {
    if (!event.key.match(/^\d$/)) event.preventDefault()
  }

  watch_effect(() => {
    emit('working', working.value)
  })

  mounted(() => {
    if (me.value?.id) {
      const raw = `+${as_phone_number(me.value.id)}`
      parse_and_apply(raw, country_code.value)
    }

    to('phone')
    on_validate_mobile_number()
  })
</script>

<template>
  <form id="profile-mobile">
    <fieldset v-if="show_mobile_input" id="phone">
      <legend :data-valid="on_validate_mobile_number() || undefined">
        {{ mobile_display }}
      </legend>
      <button
        type="button"
        id="country-toggle"
        aria-haspopup="listbox"
        :aria-expanded="show_countries"
        :aria-controls="show_countries ? 'country' : undefined"
        :aria-label="`Country, ${country?.name ?? country_code}`"
        @click.stop="show_countries = !show_countries">
        {{ country?.emoji }} +{{ phone_code(country_code) }}
      </button>
      <input
        id="mobile"
        v-model="mobile_number"
        type="tel"
        autocomplete="tel"
        aria-label="Phone number"
        :placeholder="placeholder"
        @keypress="on_mobile_keypress"
        @keyup="on_validate_mobile_number"
        @input="on_input"
        @paste.prevent="on_mobile_paste" />
      <select
        v-if="show_countries"
        id="country"
        v-model="country_code"
        autocomplete="country"
        @change="show_countries = false"
        size="8">
        <option v-for="c in countries" :key="c.code" :value="c.code">
          {{ c.emoji }} {{ c.name }} +{{ c.phone }}
        </option>
      </select>
    </fieldset>
    <fieldset id="captcha" hidden />
    <fieldset v-if="show_code">
      <input
        id="verification-code"
        v-model="code"
        type="tel"
        inputmode="numeric"
        required
        maxlength="6"
        autocomplete="one-time-code"
        placeholder="6-digit code"
        @keypress="on_code_keypress" />
    </fieldset>
    <p v-if="integrity_message" id="integrity-denied" role="alert">
      {{ integrity_message }}
    </p>
    <icon v-if="working" name="working" />
    <menu v-else>
      <button
        v-if="show_mobile_input"
        id="authorize"
        :disabled="disabled_sign_in"
        @click.prevent="on_begin_authorization">
        Text me a code
      </button>
      <button
        v-if="show_code"
        id="submit-verification"
        @click.prevent="on_sign_in_with_code">
        Verify
      </button>
    </menu>
    <p v-if="show_mobile_input" id="consent">
      By continuing you agree to the
      <router-link to="/terms">Terms</router-link>
      and
      <router-link to="/terms#privacy-policy">Privacy Policy</router-link>.
    </p>
  </form>
</template>

<style lang="stylus">
  form#profile-mobile {
    margin: base-line 0;
    svg[data-icon='remove'] {
      fill: var(--emphasis);
    }
    fieldset {
      margin-bottom: base-line;
      &#phone {
        overflow: visible;
        display: flex;
        flex-wrap: wrap;
        align-items: stretch;

        &:focus-within {
          border-color: var(--accent);
        }
        & > legend {
          flex: 0 0 100%;
        }

        button#country-toggle {
          flex-shrink: 0;
          display: flex;
          align-items: center;
          margin-right: (base-line * 0.5);
          cursor: pointer;
          white-space: nowrap;
          border: none;
          background: transparent;
          font: inherit;
          line-height: 1.5;
          opacity: 0.7;
          &:focus {
            outline: none;
          }
          &:hover {
            opacity: 1;
          }
        }
        input#mobile {
          flex: 1;
          min-width: 0;
          &:focus-visible {
            outline: none;
          }
        }
        select#country {
          flex: 0 0 100%;
          width: 100%;
          max-height: 200px;
          overflow-y: auto;
          padding-inline: (base-line * 0.25);
          @media (prefers-color-scheme: dark) {
            background-color: var(--basalt-transparent);
            border-color: var(--emphasis);
            option:hover {
              color: var(--basalt);
            }
          }
          option {
            padding-inline: (base-line * 0.25);
            cursor: pointer;
            &:hover {
              background-color: var(--accent);
              color: var(--bone);
            }
          }
        }
      }
    }

    button#sign-out {
      border: none;
      padding: 0;
    }

    menu {
      display: flex;
      justify-content: flex-end;
    }

    p#consent {
      margin: base-line 0 0;
      font-size: 0.75em;
      opacity: 0.7;
      line-height: 1.4;
      text-align: right;

      a {
        color: var(--accent);
        &:hover {
          color: var(--emphasis);
        }
      }
    }

    p#integrity-denied {
      margin-top: base-line;
      color: var(--emphasis);
      line-height: 1.4;
    }
  }
</style>
