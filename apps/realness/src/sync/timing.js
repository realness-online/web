/**
 * t1: the steps one request spent its time on, for its log line. A step
 * outside a request is dropped.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

/** @type {AsyncLocalStorage<string[]>} */
const steps = new AsyncLocalStorage()

/**
 * Run one request with an empty step list.
 * @template T
 * @param {() => T} work
 */
export const timing = work => steps.run([], work)

/**
 * Time one step of the current request.
 * @template T
 * @param {string} name
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export const timed = async (name, work) => {
  const started = performance.now()
  const result = await work()
  steps.getStore()?.push(`${name}=${Math.round(performance.now() - started)}ms`)
  return result
}

/** The current request's steps, as a log suffix; empty when none ran. */
export const timed_steps = () => {
  const list = steps.getStore() ?? []
  return list.length ? ` ${list.join(' ')}` : ''
}
