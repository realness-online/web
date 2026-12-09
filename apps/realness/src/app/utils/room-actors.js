/**
 * r3: the computers in the room. Each message's page line names the person's
 * actors and whether each is running, so chat sees what is awake before it
 * reaches for one.
 */
import { gate_api } from '@/utils/gate'
import { read_plans } from '@/utils/vault-items'

/** How long a message waits to learn the room's computers. */
const ROOM_MS = 2000

const when = actor => String(actor.last_activity || actor.created || '')

/** The actor a plan file names in its front matter, or null. */
const plan_actor = async (user, file, signal) => {
  const response = await fetch(
    `/v1/vault/plan?path=${encodeURIComponent(file)}`,
    { headers: { authorization: `Bearer ${await user.getIdToken()}` }, signal }
  )
  if (!response.ok) return null
  return read_plans(await response.text())[0]?.actor || null
}

/**
 * The person's actors, each with its state; `own` marks the one chat's
 * commands run on, the most recently used.
 * @param {any} user
 * @param {AbortSignal} signal
 */
const person_actors = async (user, signal) => {
  const { actors } = await gate_api(user, '/v1/actors', { signal })
  const [own] = actors.toSorted((a, b) => when(b).localeCompare(when(a)))
  return actors.map(actor => ({
    id: actor.id,
    state: actor.state,
    ...(actor.id === own.id ? { own: true } : {})
  }))
}

/**
 * The page line with its computers added: every actor and its state, and on a
 * plan page the plan's own actor. When they cannot be read, `actors` is null
 * and `actors_error` says why, so chat knows the computers are unknown.
 * @param {Record<string, any> | null} context
 * @param {any} user
 */
export const with_actors = async (context, user) => {
  if (!context || !user) return context
  const signal = AbortSignal.timeout(ROOM_MS)
  const { file, ...note } = context.note ?? {}
  const room = context.note ? { ...context, note } : context
  try {
    const [actors, actor] = await Promise.all([
      person_actors(user, signal),
      file ? plan_actor(user, file, signal) : null
    ])
    return {
      ...room,
      ...(file ? { note: { ...note, actor } } : {}),
      actors
    }
  } catch (error) {
    return {
      ...room,
      actors: null,
      actors_error: error instanceof Error ? error.message : String(error)
    }
  }
}
