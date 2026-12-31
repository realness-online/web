/// <reference types="vite-plus/client" />
/// <reference types="vite-plugin-pwa/client" />

declare module '@/*' {
  const component: any
  export default component
}

declare module '@/wasm/tracer.js' {
  export class ColorImageConverter {
    static new_with_string(params: string): ColorImageConverter
    init(image_data: ImageData): void
    tick(): string | null
    progress(): number
    free(): void
  }
  export function init_panic_hook(): void
  export default function init_tracer_wasm(options: {
    module_or_path: string
  }): Promise<void>
}

interface Window {
  realness?: Record<string, (...args: any[]) => unknown>
}

declare module '*.js'
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}

declare module 'country-code-emoji' {
  export function countryCodeEmoji(countryCode: string): string
}

/** p1: the harness files app chat starts with: heading, path, text. */
declare module 'virtual:explorer-brief' {
  const brief: {
    skills: { name: string; description: string; path: string }[]
    prompts: { name: string; description: string; path: string }[]
    tools: {
      extension: string
      name: string
      description: string
      parameters: object
    }[]
    person: string
  }
  export default brief
}

/** o5: each chat skill and prompt's text, by harness path, its Mac parts cut. */
declare module 'virtual:explorer-texts' {
  const texts: Record<string, string>
  export default texts
}

declare module 'virtual:pwa-register' {
  export interface RegisterSWOptions {
    immediate?: boolean
    onNeedRefresh?: () => void
    onOfflineReady?: () => void
    onRegistered?: (registration: ServiceWorkerRegistration | undefined) => void
    onRegisterError?: (error: any) => void
  }
  export function registerSW(
    options?: RegisterSWOptions
  ): (reloadPage?: boolean) => Promise<void>
}
