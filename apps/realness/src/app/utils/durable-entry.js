/**
 * The browser entry for durable: one ES module holding the harness, model
 * access, chord contexts, the IndexedDB storage, and the session row codec.
 *
 * Built by `build:durable` into `out_path('durable')`, behind the pin in
 * `durable.lock.json`. Nothing here ships in the app's own bundle: it is
 * experimental upstream code, kept separate so a fork merge cannot silently
 * change the app.
 */
export { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
export {
  entryToHtmlLine,
  htmlLineToEntry,
  sessionHtmlToEntries
} from '@earendil-works/pi-coding-agent/session-html'
export {
  GenerationTask,
  Harness,
  createRegistry,
  defineExtension,
  hook,
  section
} from '@earendil-works/pi-durable'
export {
  createCodemodeExtension,
  createCodemodeTool,
  namespacesOf
} from '@earendil-works/pi-durable/codemode'
export { InlineCodemodeSandbox } from '@earendil-works/pi-codemode/portable'
export {
  createToolSearchExtension,
  createToolSearchTool
} from '@earendil-works/pi-durable/tool-search'
export { createModels, createProvider } from '@earendil-works/pi-ai'
export { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
export { BrowserHtmlStorage } from 'pi-durable-storage-html'
export {
  createBashTool,
  createReadTool,
  createWriteTool,
  createEditTool
} from '@earendil-works/pi-durable/tools'
export { LineScanner } from '@earendil-works/pi-durable/env'
export { findLatestKind, readTail, readTranscript } from './durable-read.js'
