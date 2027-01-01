import { registerHooks as register_hooks } from 'node:module'
import { pathToFileURL as path_to_file_url } from 'node:url'

const app = path_to_file_url(
  new URL('../../../src/app/', import.meta.url).pathname
).href

register_hooks({
  resolve: (specifier, context, next) => {
    if (!specifier.startsWith('@/')) return next(specifier, context)
    const path = specifier.slice(2)
    return next(`${app}${path}${path.endsWith('.js') ? '' : '.js'}`, context)
  }
})
