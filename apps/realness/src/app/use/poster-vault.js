/** @fileoverview The app's own wiring for `save_poster_to_vault`. */

import { gather_thoughts, poster_html } from '@/use/sync-folder'
import { current_user, directory, upload } from '@/utils/serverless'
import { backend } from '@/persistence/store-backend'

/** @returns {import('@/utils/poster-vault').Poster_Vault} */
export const default_poster_vault = () => ({
  token: async () => (await current_user.value?.getIdToken()) ?? null,
  thoughts: gather_thoughts,
  html: poster_html,
  upload: (path, data) => upload(path, data, {}),
  directory,
  move: backend.move,
  remove: backend.remove
})
