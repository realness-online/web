import {
  configDefaults as config_defaults,
  defineConfig as define_config
} from 'vite-plus'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath as file_url_to_path } from 'node:url'
import { existsSync as exists_sync, readFileSync as read_file_sync } from 'fs'
import path from 'path'
import { execFile as exec_file } from 'node:child_process'
import { promisify } from 'node:util'
import {
  product_paths,
  project_root as product_root
} from '#root/src/settings/layout.js'
import { frontend_out, out_path } from '#root/src/settings/output.js'
import { realness_pwa } from '#root/packages/pwa/src/vite.js'
import { vault_style } from '#root/src/publish/vault-style.js'
import { local_settings } from '#root/src/settings/environments.js'
import { cert_paths, host_label } from '#root/src/control/host-name.js'

/** lc3: this host's Let's Encrypt wildcard for <host>.realness.online, or null. */
const host_cert = (() => {
  try {
    const host = host_label()
    const paths = cert_paths(host)
    if (!exists_sync(paths.key) || !exists_sync(paths.cert)) return null
    return {
      name: `${host}.realness.online`,
      key: read_file_sync(paths.key),
      cert: read_file_sync(paths.cert)
    }
  } catch {
    return null
  }
})()
const https_port = 443
const http_port = 5173
import wasm from 'vite-plugin-wasm'
import { explorer_brief } from '#root/scripts/lib/explorer-brief.js'

/** One durable build at a time, shared by every request that finds it missing. */
let durable_build
const build_durable = () =>
  (durable_build ??= promisify(exec_file)('npm', ['run', 'build:durable'], {
    cwd: product_root
  }).finally(() => (durable_build = undefined)))

/** The durable bundle is built by `build:durable`; dev serves it from the output folder and rebuilds it when a build removed it. */
const durable_bundle = () => ({
  name: 'durable-bundle',
  apply: 'serve',
  resolveId(source) {
    if (source === '/pi-durable.browser.js')
      return { id: source, external: true }
  },
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      const [url] = (request.url ?? '').split('?')
      if (
        url !== '/pi-durable.browser.js' &&
        url !== '/pi-durable.browser.js.map' &&
        url !== '/quickjs.wasm'
      )
        return next()
      const file = frontend_out(url.slice(1))
      if (!exists_sync(file)) await build_durable()
      response.setHeader(
        'content-type',
        url.endsWith('.map')
          ? 'application/json'
          : url.endsWith('.wasm')
            ? 'application/wasm'
            : 'text/javascript'
      )
      response.end(read_file_sync(file))
    })
  }
})

/** a3: build the dashboard from this Mac's vault and index when the app opens it. */
const read_request_body = request =>
  new Promise(resolve => {
    let body = ''
    request.on('data', chunk => (body += chunk))
    request.on('end', () => resolve(body))
  })

const dashboard_local = () => ({
  name: 'dashboard-local',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      const [url] = (request.url ?? '').split('?')
      const root = path.resolve(product_root, '../..')
      try {
        if (url === '/local/dashboard') {
          const { build_dashboard } = await import('./src/dashboard/build.js')
          response.setHeader('content-type', 'text/html; charset=utf-8')
          response.setHeader('cache-control', 'no-store')
          response.end(build_dashboard(root))
          return
        }
        if (url === '/local/gates') {
          const { pending_gates, gates_html } =
            await import('./src/dashboard/gates.js')
          response.setHeader('content-type', 'text/html; charset=utf-8')
          response.setHeader('cache-control', 'no-store')
          response.end(gates_html(root, pending_gates(root)))
          return
        }
        if (url === '/local/gates/answer' || url === '/local/gates/undo') {
          const body = JSON.parse(await read_request_body(request))
          const gates = await import('./src/dashboard/gates.js')
          try {
            if (url.endsWith('/answer'))
              gates.approve_gate(root, body.file, body.id)
            else gates.undo_gate(root, body.file, body.id)
            response.writeHead(204)
          } catch (error) {
            response.writeHead(error.status || 400, {
              'content-type': 'text/plain; charset=utf-8'
            })
            response.end(error.message)
          }
          response.end()
          return
        }
        return next()
      } catch (error) {
        next(error)
      }
    })
  }
})

/** The stylesheet vault pages link: the renderer's four sheets as one. */
const vault_styles = () => ({
  name: 'vault-styles',
  apply: 'build',
  generateBundle() {
    const folder = path.join(product_root, 'tools/publish/renderer/static')
    this.emitFile({
      type: 'asset',
      fileName: 'style.css',
      source: vault_style(folder)
    })
  }
})

const package_version = JSON.parse(
  read_file_sync(new URL('./package.json', import.meta.url), 'utf8')
).version
const icon_version = package_version
const { app: app_root } = product_paths()

/** index.html icon links carry the same ?v= as the manifest icons. */
const icon_version_in_html = () => ({
  name: 'icon-version',
  transformIndexHtml: html => html.replaceAll('%ICON_VERSION%', icon_version)
})
const test_aliases = {
  '/scripts/register.js': path.resolve('packages/pwa/src/register.js'),
  '/scripts/watch-for-updates.js': path.resolve(
    'packages/pwa/src/watch-for-updates.js'
  ),
  '/pi-durable.browser.js': frontend_out('pi-durable.browser.js'),
  '/quickjs.wasm': frontend_out('quickjs.wasm'),
  '/scripts/template-for-polyfill.js': 'template-for-polyfill'
}
const manual_chunk_rules = {
  firebase_auth: ['@firebase/auth'],
  vendor: [
    'vue',
    'vue-router',
    '@vueuse/core',
    '@firebase/app',
    '@firebase/firestore',
    '@firebase/storage'
  ],
  libphonenumber: ['libphonenumber-js']
}

const get_manual_chunk = id => {
  for (const [chunk_name, package_names] of Object.entries(manual_chunk_rules))
    for (const package_name of package_names)
      if (id.includes(`/node_modules/${package_name}/`)) return chunk_name
}

/** Same-origin routes to the local gate and model proxy, so a phone reaches them. */
const local_routes = {
  '/gate': {
    target: `http://127.0.0.1:${local_settings.gate_port}`,
    ws: true,
    rewrite: url => url.replace(/^\/gate/, '')
  },
  '/model': {
    target: `http://127.0.0.1:${local_settings.proxy_port}`,
    rewrite: url => url.replace(/^\/model/, '')
  },
  '/sign-in': {
    target: `http://127.0.0.1:${local_settings.sign_in_port}`,
    rewrite: url => url.replace(/^\/sign-in/, '')
  },
  '/sync': {
    target: `http://127.0.0.1:${local_settings.sync_port}`,
    rewrite: url => url.replace(/^\/sync/, '')
  }
}

/** One config for the web app's dev, build, and specs, and the lint and format rules for the whole package; Vite+ reads lint and fmt only from the package root. */
/** Source only a real browser can run; `npm run test:browser` measures it. */
export const browser_only = ['src/app/utils/explorer.js']

export default define_config(({ mode }) => ({
  lint: {
    plugins: ['oxc', 'typescript', 'unicorn', 'react', 'vue'],
    jsPlugins: ['eslint-plugin-compat'],
    categories: {
      correctness: 'warn'
    },
    env: {
      builtin: true,
      es2022: true,
      browser: true,
      node: true,
      serviceworker: true,
      worker: true
    },
    globals: {
      defineProps: 'readonly',
      defineEmits: 'readonly',
      defineExpose: 'readonly',
      defineOptions: 'readonly',
      withDefaults: 'readonly',
      workbox: 'readonly'
    },
    ignorePatterns: [
      '**/dist/**',
      '**/dist-ssr/**',
      '**/coverage/**',
      'public/**/*.js',
      'tracer/**',
      '**/docs/generated/**',
      '**/specs/**',
      'checks/**',
      '**/test/**',
      'src/app/wasm/tracer.js',
      'src/app/prerender/toc.js',
      'scripts/*.html'
    ],
    rules: {
      'compat/compat': 'error',
      'no-import-assign': 'off',
      curly: ['error', 'multi'],
      'no-console': [
        'error',
        {
          allow: [
            'warn',
            'error',
            'info',
            'time',
            'timeEnd',
            'group',
            'groupEnd'
          ]
        }
      ],
      'no-debugger': 'error',
      'no-unused-vars': [
        'error',
        {
          args: 'none'
        }
      ],
      'prefer-const': 'error',
      'no-var': 'error',
      eqeqeq: ['error', 'always'],
      'arrow-body-style': ['error', 'as-needed'],
      'no-param-reassign': 'error',
      'require-await': 'error',
      'max-lines-per-function': ['warn', 200],
      complexity: ['warn', 30],
      'no-unsafe-optional-chaining': 'error',
      'no-constant-binary-expression': 'error',
      'no-unused-private-class-members': 'error',
      'no-use-before-define': [
        'error',
        {
          functions: false,
          classes: true,
          variables: false,
          allowNamedExports: false
        }
      ],
      'prefer-template': 'error',
      'prefer-destructuring': [
        'error',
        {
          array: true,
          object: true
        }
      ],
      'prefer-rest-params': 'error',
      'prefer-spread': 'error',
      'no-array-constructor': 'error',
      'no-async-promise-executor': 'error',
      'no-promise-executor-return': 'error',
      'max-nested-callbacks': ['error', 5],
      'prefer-promise-reject-errors': 'error',
      'max-depth': ['error', 5],
      'max-params': ['error', 5],
      'no-magic-numbers': [
        'warn',
        {
          ignore: [
            -1, 0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 50, 60, 70, 80, 90
          ],
          enforceConst: true
        }
      ],
      'no-nested-ternary': 'error',
      'vue/define-props-declaration': ['error', 'runtime'],
      'vue/valid-define-props': 'error',
      'vue/define-emits-declaration': ['error', 'runtime'],
      'vue/valid-define-emits': 'error',
      'no-else-return': 'error',
      'no-lonely-if': 'error',
      'no-unneeded-ternary': 'error',
      'no-useless-return': 'error',
      'object-shorthand': ['error', 'always'],
      'prefer-object-spread': 'error',
      'no-useless-computed-key': 'error',
      'no-template-curly-in-string': 'error',
      'no-await-in-loop': 'warn',
      'no-loss-of-precision': 'error',
      'no-undef': 'error'
    },
    overrides: [
      {
        files: ['**/*.{test,spec}.{js,vue}', '**/specs/**/*.{js,vue}'],
        rules: {
          'vitest/expect-expect': 'error',
          'vitest/no-commented-out-tests': 'error',
          'vitest/no-conditional-expect': 'error',
          'vitest/no-disabled-tests': 'warn',
          'vitest/no-focused-tests': 'error',
          'vitest/no-identical-title': 'error',
          'vitest/no-import-node-test': 'error',
          'vitest/no-interpolation-in-snapshots': 'error',
          'vitest/no-mocks-import': 'error',
          'vitest/no-standalone-expect': 'error',
          'vitest/no-unneeded-async-expect-function': 'error',
          'vitest/prefer-called-exactly-once-with': 'error',
          'vitest/require-local-test-context-for-concurrent-snapshots': 'error',
          'vitest/valid-describe-callback': 'error',
          'vitest/valid-expect': 'error',
          'vitest/valid-expect-in-promise': 'error',
          'vitest/valid-title': 'error'
        },
        plugins: ['vitest'],
        env: {
          jest: true
        }
      },
      {
        files: ['**/specs/**/*.{js,vue}'],
        globals: {
          read_mock_file: 'readonly'
        }
      },
      {
        files: ['vite.config.js'],
        rules: {
          'no-magic-numbers': 'off'
        }
      },
      {
        files: ['tools/desktop/**'],
        globals: {
          Deno: 'readonly'
        }
      },
      {
        files: ['scripts/**', 'src/app/views/OgCandidates.vue'],
        rules: {
          'no-await-in-loop': 'off'
        }
      }
    ],
    options: {
      typeAware: false,
      typeCheck: false,
      denyWarnings: true
    }
  },
  fmt: {
    semi: false,
    singleQuote: true,
    trailingComma: 'none',
    bracketSameLine: true,
    arrowParens: 'avoid',
    vueIndentScriptAndStyle: true,
    printWidth: 80,
    sortPackageJson: false,
    ignorePatterns: [
      'dist/',
      'coverage/',
      'public/*.worker.js',
      'src/app/wasm/tracer.js',
      'src/app/prerender/toc.js',
      'scripts/*.html'
    ]
  },
  build: {
    outDir: frontend_out(),
    emptyOutDir: true,
    target: 'esnext',
    cssTarget: ['safari15', 'chrome111'],
    cssMinify: 'lightningcss',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: get_manual_chunk
      }
    }
  },
  define: {
    'import.meta.env.PACKAGE_VERSION': JSON.stringify(package_version)
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: host_cert ? [host_cert.name, `.${host_cert.name}`] : [],
    proxy: {
      ...(mode === 'dev-local' && local_routes),
      '/v1/': {
        target:
          mode === 'dev-local'
            ? `http://127.0.0.1:${local_settings.sync_port}`
            : 'https://realness-sync-639469569733.us-central1.run.app',
        changeOrigin: true
      },
      '/sites/': {
        target:
          mode === 'dev-local'
            ? `http://127.0.0.1:${local_settings.sync_port}`
            : 'https://realness-sync-639469569733.us-central1.run.app',
        changeOrigin: true
      },
      '/pay/': {
        target: 'https://realness-proxy-ugrvql7riq-wl.a.run.app',
        changeOrigin: true
      }
    },
    port: host_cert ? https_port : http_port,
    watch: {
      ignored: [
        '**/artifacts/**',
        '**/dist/**',
        '**/node_modules/**',
        '**/.auto/**',
        'functions/**',
        'server/**',
        'specs/**',
        'checks/**'
      ]
    },
    ...(host_cert && {
      https: { key: host_cert.key, cert: host_cert.cert },
      hmr: { port: https_port, protocol: 'wss' }
    }),
    headers: {
      'Access-Control-Allow-Private-Network': 'true',
      'X-Vite-Mode': mode
    }
  },
  resolve: {
    dedupe: ['vue'],
    alias: {
      '@/wasm': out_path('wasm'),
      '@': app_root,
      '/src/app': app_root,
      '@@': file_url_to_path(new URL('./specs/app/mocks', import.meta.url))
    },
    extensions: ['.js', '.json', '.vue']
  },
  css: {
    preprocessorOptions: {
      stylus: {
        imports: [path.join(app_root, 'style/base-line.styl')]
      }
    }
  },
  plugins: [
    vue({
      template: {
        transformAssetUrls: { includeAbsolute: true },
        compilerOptions: {
          isCustomElement: tag => tag.startsWith('stripe-')
        }
      }
    }),
    wasm(),
    durable_bundle(),
    dashboard_local(),
    vault_styles(),
    explorer_brief(),
    icon_version_in_html(),
    realness_pwa({
      profile: 'app',
      name: 'Realness',
      description: 'Realness',
      icon_version,
      manifest: { orientation: 'portrait' },
      workbox: {
        maximumFileSizeToCacheInBytes: 4000000,
        globIgnores: ['**/ghostty-vt-*.wasm'],
        importScripts: ['/push-handlers.js']
      },
      plugin: {
        devOptions: { enabled: false },
        minify: true,
        includeAssets: [
          'vector.worker.js',
          'fonts/*.woff2',
          'icons.svg',
          'brands/*.svg',
          'brands/*.png',
          'sitemap.xml',
          'robots.txt',
          'llms.txt',
          'documentation.md',
          'vault-docs.md'
        ]
      }
    })
  ],
  test: {
    root: '.',
    alias: test_aliases,
    globals: true,
    environment: 'happy-dom',
    reporters: ['default'],
    include: ['specs/app/**/*.spec.js', 'packages/*/specs/**/*.spec.js'],
    exclude: [
      ...config_defaults.exclude,
      '**/setup.js',
      '**/mocks/**',
      'specs/app/storage-rules/**',
      'specs/app/browser/**'
    ],
    testTimeout: 30000,
    coverage: {
      include: [
        'src/app/**/*.js',
        'src/app/**/*.vue',
        'packages/*/src/**/*.js',
        'scripts/**/*.js',
        'public/push-handlers.js',
        'src/sign-on/browser/**/*.js',
        'tools/publish/renderer/static/scripts/**/*.js',
        '../../.pi/bin/harness/commands/page.js'
      ],
      allowExternal: true,
      exclude: [
        'specs/**',
        'checks/**',
        'mocks/**',
        'node_modules/**',
        'dist/**',
        'docs/**',
        'src/app/main.js',
        'src/app/router.js',
        'src/app/wasm/**',
        ...browser_only
      ],
      thresholds: {
        lines: 80,
        branches: 80,
        statements: 80,
        functions: 80
      },
      provider: 'v8',
      reporter: ['text', 'html', 'json', 'lcov'],
      reportsDirectory: out_path('frontend', 'coverage'),
      reportOnFailure: true
    },
    mockReset: false,
    setupFiles: [
      './specs/app/setup.js',
      './specs/app/mocks/default.js',
      './specs/app/mocks/browser/console.js',
      './specs/app/mocks/browser/fetch.js',
      './specs/app/mocks/browser/worker.js',
      './specs/app/mocks/browser/indexedDB.js',
      './specs/app/mocks/browser/localStorage.js',
      './specs/app/mocks/browser/createrange.js',
      './specs/app/mocks/browser/scrollIntoView.js',
      './specs/app/mocks/browser/IntersectionObserver.js',
      './specs/app/mocks/browser/FileReaderSync.js'
    ]
  }
}))
