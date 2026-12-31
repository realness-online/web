import { gate_fetch, start_actor, wake_halo } from '@/utils/gate'
import { records } from '@/utils/stream-records'

const failure = (code, cause, spill_path = undefined) => ({
  ok: /** @type {const} */ (false),
  error: Object.assign(new Error(cause.message ?? String(cause)), {
    name: 'ExecutionError',
    code,
    ...(spill_path ? { spillPath: spill_path } : {})
  })
})

/** How long a command waits for its actor before it gives up. */
export const START_LIMIT_MS = 20_000

/**
 * Start the actor, or fail with "No computer available" after START_LIMIT_MS.
 * @param {Parameters<typeof start_actor>[0]} user
 * @param {NonNullable<Parameters<typeof start_actor>[1]>} options
 */
const start_limited = async (user, { signal, ...options }) => {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), START_LIMIT_MS)
  try {
    return await start_actor(user, {
      ...options,
      signal: signal ? AbortSignal.any([signal, limit.signal]) : limit.signal
    })
  } catch (cause) {
    if (!limit.signal.aborted || signal?.aborted) throw cause
    throw Object.assign(new Error('No computer available', { cause }), {
      code: 'no_computer'
    })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Start the actor; a parked halo is woken first, as typing in the terminal does.
 * @param {Parameters<typeof start_actor>[0]} user
 * @param {NonNullable<Parameters<typeof start_actor>[1]>} options
 */
const start_in_time = async (user, options) => {
  try {
    return await start_limited(user, options)
  } catch (cause) {
    if (!cause.sleeping) throw cause
    await wake_halo(user)
    return start_limited(user, options)
  }
}

const output_bytes = data =>
  Uint8Array.from(atob(data), character => character.charCodeAt(0))

const command_output = (options, context) => {
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() }
  const send = (text, stream) => {
    if (!text || !options.onOutput) return
    try {
      options.onOutput(text, context, { stream })
    } catch (cause) {
      throw Object.assign(
        new Error('Command output callback failed', { cause }),
        {
          code: 'callback_error'
        }
      )
    }
  }
  return {
    push(frame) {
      if (!Object.hasOwn(decoders, frame.stream))
        throw new Error('Invalid command output stream')
      send(
        decoders[frame.stream].decode(output_bytes(frame.data_b64), {
          stream: true
        }),
        frame.stream
      )
    },
    finish() {
      for (const [stream, decoder] of Object.entries(decoders))
        send(decoder.decode(), stream)
    }
  }
}

/**
 * @param {{ getIdToken: () => Promise<string> }} user
 * @param {{ actor?: string, cwd?: string, on_progress?: (event: any) => void, on_starting?: () => void }} [settings]
 */
export const create_vm_env = (
  user,
  {
    actor,
    cwd = '/realness',
    on_progress = () => {},
    on_starting = () => {}
  } = {}
) => {
  const running = new Map()
  let target = actor
  return {
    cwd,
    /** The actor this chat's commands run on, once one has started. */
    get actor() {
      return target
    },
    async exec(command, options = {}, context) {
      const controller = new AbortController()
      const signal = context.abortSignal
        ? AbortSignal.any([context.abortSignal, controller.signal])
        : controller.signal
      let finished
      running.set(
        controller,
        new Promise(resolve => {
          finished = resolve
        })
      )
      try {
        signal.throwIfAborted()
        if (!target) on_starting()
        const ready = await start_in_time(user, {
          actor: target,
          signal,
          on_progress
        })
        signal.throwIfAborted()
        const { id } = ready
        if (typeof id !== 'string' || !id || (target && id !== target))
          throw new Error('Command startup changed actor')
        target = id
        const response = await gate_fetch(
          user,
          `/v1/actors/${encodeURIComponent(id)}/exec`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            signal,
            body: JSON.stringify({
              argv:
                typeof command === 'string'
                  ? ['/bin/bash', '-c', command]
                  : command,
              cwd: options.cwd ?? cwd,
              env: options.env,
              inherit_env: options.inheritEnv,
              timeout: options.timeout ?? 0,
              spill: options.spill,
              stream: true
            })
          }
        )
        const output = command_output(options, context)
        for await (const frame of records(response.body)) {
          signal.throwIfAborted()
          if (frame.type === 'output') output.push(frame)
          else if (frame.type === 'exit') {
            output.finish()
            if (!Number.isInteger(frame.exit_code))
              throw new Error('Invalid command exit status')
            const value = {
              exitCode: frame.exit_code,
              ...(frame.spill_path ? { spillPath: frame.spill_path } : {})
            }
            if (!frame.error) return { ok: /** @type {const} */ (true), value }
            return failure(
              frame.error,
              `Command failed: ${frame.error}`,
              frame.spill_path
            )
          } else throw new Error('Invalid command frame')
        }
        throw new Error('Command stream ended before exit status')
      } catch (cause) {
        return failure(
          signal.aborted ? 'aborted' : (cause.code ?? 'unknown'),
          cause
        )
      } finally {
        controller.abort()
        running.delete(controller)
        finished()
      }
    },
    async cleanup() {
      const pending = [...running.values()]
      for (const controller of running.keys()) controller.abort()
      await Promise.all(pending)
    }
  }
}
