import { machine } from './machine.js'

/** The sign-on form's steps and the moves between them. */
export const SIGN_ON = machine({
  loading: ['phone'],
  phone: ['checking'],
  checking: ['phone', 'captcha'],
  captcha: ['phone', 'code'],
  code: ['confirming', 'phone'],
  confirming: ['code', 'signed_on'],
  signed_on: []
})
