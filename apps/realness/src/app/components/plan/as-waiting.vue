<template>
  <section v-if="changes.length || conflicts.length" aria-label="Waiting">
    <template v-if="changes.length">
      <h2>Actor work to bring in</h2>
      <article v-for="group in groups" :key="group.key">
        <header>
          <h3>{{ group.name }}</h3>
          <p>
            An actor changed
            {{ count_files(group.files) }},
            <time :datetime="group.latest">{{ when(group.latest) }}</time>
          </p>
        </header>
        <ul>
          <li>
            {{ group.summary.added }} new, {{ group.summary.changed }} changed
          </li>
          <li>
            Mostly
            <template
              v-for="([name, count], i) in group.summary.kinds.slice(0, 3)"
              :key="name">
              {{ i ? ', ' : '' }}<code>{{ name }}</code> ({{ count }})
            </template>
          </li>
          <li v-for="[reason, count] in group.summary.reasons" :key="reason">
            {{ count }} wait: {{ reason }}
          </li>
        </ul>
        <menu>
          <li>
            <button
              type="button"
              :disabled="busy[group.key]"
              @click="decide_all(group, 'approve')">
              Admit {{ count_files(group.files) }}
            </button>
          </li>
          <li>
            <button
              type="button"
              :disabled="busy[group.key]"
              @click="decide_all(group, 'reject')">
              Keep your vault's copy
            </button>
          </li>
        </menu>
        <p v-if="failed[group.key]" role="status">{{ failed[group.key] }}</p>
        <details>
          <summary>See the files</summary>
          <details
            v-for="change in group.changes"
            :key="change.path + change.at"
            @toggle="look(change, $event)">
            <summary>
              <code>{{ change.path }}</code>
              <time :datetime="change.at">{{ when(change.at) }}</time>
            </summary>
            <pre v-if="shown[change.held]">{{ shown[change.held] }}</pre>
            <menu>
              <li>
                <button
                  type="button"
                  @click="verdict(group, change, 'approve')">
                  Admit
                </button>
              </li>
              <li>
                <button type="button" @click="verdict(group, change, 'reject')">
                  Keep your vault's copy
                </button>
              </li>
            </menu>
          </details>
        </details>
      </article>
    </template>
    <template v-if="conflicts.length">
      <h2>Sync conflicts to resolve</h2>
      <article v-for="group in conflict_groups" :key="group.key">
        <header>
          <h3>{{ group.name }}</h3>
          <time :datetime="group.found">{{ when(group.found) }}</time>
        </header>
        <menu v-if="safe_left(group).length > 1">
          <li>
            <button type="button" @click="settle_all(group)">
              Do the best thing for all {{ safe_left(group).length }}
            </button>
          </li>
        </menu>
        <ol>
          <li v-for="conflict in group.conflicts" :key="conflict_key(conflict)">
            <h4 :title="conflict.file">
              {{ describe_file(conflict.file).name }}
            </h4>
            <p v-if="done[conflict_key(conflict)]" role="status">
              {{ done_text(done[conflict_key(conflict)]) }}
            </p>
            <template v-else>
              <p>{{ advise(conflict).situation }}</p>
              <menu v-if="asking[conflict_key(conflict)]">
                <li>
                  <button
                    type="button"
                    :disabled="working[conflict_key(conflict)]"
                    @click="
                      settle(conflict, asking[conflict_key(conflict)].choice)
                    ">
                    {{ asking[conflict_key(conflict)].label }}, lose
                    {{ asking[conflict_key(conflict)].loses }}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    @click="delete asking[conflict_key(conflict)]">
                    Cancel
                  </button>
                </li>
              </menu>
              <menu v-else>
                <li
                  v-for="option in advise(conflict).choices"
                  :key="option.choice">
                  <button
                    type="button"
                    :disabled="working[conflict_key(conflict)]"
                    @click="choose(conflict, option)">
                    {{ option.label }}
                  </button>
                </li>
              </menu>
              <p v-if="failed_conflict[conflict_key(conflict)]" role="status">
                {{ failed_conflict[conflict_key(conflict)] }}
              </p>
              <details
                v-if="
                  Number(conflict.mine_only) || Number(conflict.theirs_only)
                "
                @toggle="look_conflict(conflict, $event)">
                <summary>See the lines that differ</summary>
                <template v-if="previews[conflict_key(conflict)]">
                  <template
                    v-for="[side, label] in [
                      ['mine', 'Only on the Mac'],
                      ['theirs', 'Only in the cloud']
                    ]"
                    :key="side">
                    <h5 v-if="previews[conflict_key(conflict)][side].length">
                      {{ label }}
                    </h5>
                    <ul>
                      <li
                        v-for="(line, i) in previews[conflict_key(conflict)][
                          side
                        ].slice(0, 20)"
                        :key="i">
                        {{ line }}
                      </li>
                    </ul>
                  </template>
                </template>
                <p v-else>Loading...</p>
              </details>
            </template>
          </li>
        </ol>
      </article>
    </template>
  </section>
</template>

<script setup>
  import { computed, onMounted as mounted, reactive, ref } from 'vue'
  import { only_lines } from '#root/lib/only-lines.js'
  import { settled_token } from '@/utils/settled-user'
  import {
    announce_count,
    conflict_texts,
    decide,
    advise,
    describe_file,
    done_text,
    group_conflicts,
    group_waiting,
    held_text,
    load_conflicts,
    load_waiting,
    resolve_conflict
  } from '@/utils/waiting'

  /** @type {import('vue').Ref<Record<string, string>[]>} */
  const changes = ref([])
  /** @type {import('vue').Ref<Record<string, string>[]>} */
  const conflicts = ref([])
  /** @type {Record<string, string>} */
  const shown = reactive({})
  /** @type {Record<string, boolean>} */
  const busy = reactive({})
  /** @type {Record<string, string>} */
  const failed = reactive({})
  /** @type {Record<string, { mine: string, theirs: string }>} */
  const previews = reactive({})
  /** @type {Record<string, string>} */
  const failed_conflict = reactive({})

  const groups = computed(() => group_waiting(changes.value))
  const conflict_groups = computed(() => group_conflicts(conflicts.value))
  /** @param {number} count */
  const count_files = count => `${count} ${count === 1 ? 'file' : 'files'}`

  const when = at =>
    new Date(at).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    })

  const conflict_key = conflict => `${conflict.file}\n${conflict.copy}`
  const load = async () => {
    const token = await settled_token()
    const [next_changes, next_conflicts] = await Promise.all([
      load_waiting(token, localStorage.me),
      load_conflicts(token)
    ])
    changes.value = next_changes
    conflicts.value = next_conflicts
    announce_count(changes.value.length + conflicts.value.length)
  }

  const look_conflict = async (conflict, event) => {
    const key = conflict_key(conflict)
    if (!event.target.open || previews[key]) return
    const texts = await conflict_texts(await settled_token(), conflict)
    previews[key] = only_lines(texts.mine, texts.theirs)
  }

  /** @type {Record<string, string>} */
  const done = reactive({})
  /** @type {Record<string, { choice: string, label: string, loses: string }>} */
  const asking = reactive({})
  /** @type {Record<string, boolean>} */
  const working = reactive({})

  const safe_left = group =>
    group.conflicts.filter(
      conflict =>
        !done[conflict_key(conflict)] && !advise(conflict).choices[0].loses
    )

  const settle = async (conflict, choice) => {
    const key = conflict_key(conflict)
    working[key] = true
    failed_conflict[key] = ''
    const taken = await resolve_conflict(
      await settled_token(),
      choice,
      conflict
    )
    working[key] = false
    delete asking[key]
    if (!taken) {
      failed_conflict[key] = 'That could not be saved. Try again.'
      return
    }
    done[key] = choice
    announce_count(
      changes.value.length +
        conflicts.value.filter(item => !done[conflict_key(item)]).length
    )
  }

  const choose = (conflict, option) => {
    if (option.loses) asking[conflict_key(conflict)] = option
    else settle(conflict, option.choice)
  }

  const settle_all = async group => {
    for (const conflict of [...safe_left(group)].reverse())
      // eslint-disable-next-line no-await-in-loop -- a leftover copy resolves before the file it copies
      await settle(conflict, advise(conflict).choices[0].choice)
  }

  const look = async (change, event) => {
    if (!event.target.open || shown[change.held]) return
    shown[change.held] = await held_text(await settled_token(), change)
  }

  const decide_all = async (group, chosen) => {
    busy[group.key] = true
    failed[group.key] = ''
    const token = await settled_token()
    let missed = 0
    for (const change of group.changes)
      // eslint-disable-next-line no-await-in-loop -- oldest first, so the newest write stays
      if (!(await decide(token, chosen, change))) missed++
    if (missed) failed[group.key] = `${missed} could not be saved. Try again.`
    busy[group.key] = false
    await load()
  }

  const verdict = async (group, change, chosen) => {
    failed[group.key] = ''
    const taken = await decide(await settled_token(), chosen, change)
    if (!taken) failed[group.key] = `${change.path} could not be saved.`
    await load()
  }

  mounted(load)
  defineExpose({ load })
</script>

<style lang="stylus">
  section[aria-label='Waiting'] {
    max-inline-size: 72rem;
    margin: 0 auto calc(var(--base-line) * 2);
    padding-inline: var(--base-line);
    color: var(--contrast);
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr));
    gap: var(--base-line);
    align-items: start;

    h2 {
      grid-column: 1 / -1;
      margin-block: var(--base-line) 0;
    }

    & > article {
      display: flex;
      flex-direction: column;
      gap: calc(var(--base-line) * 0.5);
      min-inline-size: 0;
      padding: calc(var(--base-line) * 0.75);
      border: 1px solid var(--muted-text);
      border-radius: calc(var(--base-line) * 0.5);
      overflow-wrap: anywhere;

      & > header {
        display: block;

        h3 {
          margin: 0;
          font-size: inherit;
          font-weight: 600;
        }

        p {
          margin: 0;
          font-size: smaller;
          color: var(--muted-text);
        }
      }

      & > ul {
        display: grid;
        gap: calc(var(--base-line) * 0.25);
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: smaller;
      }

      & > ol {
        display: grid;
        gap: calc(var(--base-line) * 0.75);
        margin: 0;
        padding: 0;
        list-style: none;

        & > li {
          display: grid;
          gap: calc(var(--base-line) * 0.25);
        }

        h4,
        p {
          margin: 0;
        }

        h4 {
          font-size: inherit;
          font-weight: 600;
        }

        p {
          font-size: smaller;
          color: var(--muted-text);
        }

        p[role='status'] {
          color: var(--contrast);
        }

        h5 {
          margin: calc(var(--base-line) * 0.25) 0 0;
          font-size: inherit;
        }

        details ul {
          margin: 0;
          padding-inline-start: var(--base-line);
        }
      }

      & > menu {
        flex-wrap: wrap;
      }

      .confirm {
        padding-block: calc(var(--base-line) * 0.25);

        p {
          margin: 0 0 calc(var(--base-line) * 0.25);
          font-size: smaller;
        }
      }
    }

    menu {
      display: flex;
      gap: calc(var(--base-line) * 0.5);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    button {
      padding: calc(var(--base-line) * 0.2) calc(var(--base-line) * 0.6);
      border: 1px solid var(--muted-text);
      border-radius: calc(var(--base-line) * 0.25);
      background: none;
      color: inherit;
      font: inherit;
      font-size: smaller;
      text-transform: none;
    }

    menu li:first-child button {
      border-color: var(--accent);
    }

    small {
      display: flex;
      gap: calc(var(--base-line) * 0.5);
      color: var(--muted-text);

      [data-more] {
        color: var(--contrast);
        font-weight: 600;
      }
    }

    time,
    code {
      color: inherit;
      font-size: inherit;
    }

    details {
      font-size: smaller;

      pre {
        max-block-size: 30rem;
        overflow: auto;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      details summary {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: var(--base-line);
        color: var(--muted-text);

        code {
          overflow-wrap: anywhere;
          color: var(--contrast);
        }
      }

      details {
        margin-inline-start: var(--base-line);
      }
    }

  }
</style>
