import { fileURLToPath } from 'node:url'
import tres from '@tresjs/core/template-compiler-options'
// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    'nuxt-auth-utils'
  ],

  devtools: {
    enabled: true
  },

  app: {
    head: {
      title: 'WireBender',
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/icon.svg' }
      ]
    }
  },

  css: ['~/assets/css/main.css'],

  // TresJS elements (<TresMesh>, <primitive>) belong to its own renderer, not to Vue's.
  vue: {
    compilerOptions: tres.template.compilerOptions
  },

  runtimeConfig: {
    session: {
      maxAge: 60 * 60 * 24 * 30
    }
  },

  alias: {
    '~core': fileURLToPath(new URL('./core', import.meta.url))
  },

  // The page where a person approves an assistant must never be shown inside another site's frame.
  routeRules: {
    '/oauth/authorize': { headers: { 'x-frame-options': 'DENY', 'content-security-policy': 'frame-ancestors \'none\'' } }
  },

  compatibilityDate: '2026-06-30',

  // Live boards speak the y-websocket protocol on /_ws/board/<id>.
  nitro: {
    experimental: {
      websocket: true
    }
  },

  // `pnpm dev` listens on the network (--host) and Vite serves project files under
  // /_nuxt/ before the access check runs: never the data folder or a database.
  vite: {
    // Bundled at startup: found at runtime instead, Vite re-bundles during the first page load
    // and the page ends up with two copies of @unhead/vue ("useHead() was called without
    // provide context"). The list is the one Vite printed for this app.
    optimizeDeps: {
      include: ['zod', 'yjs', 'y-websocket', 'lib0/decoding', 'lib0/encoding']
    },
    server: {
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/*.sqlite', '**/*.sqlite-*', '**/backups/**']
      }
    }
  },

  // export/ is not imported by the app; include it so `nuxt typecheck` covers it.
  typescript: {
    tsConfig: {
      include: ['../export/**/*']
    }
  },

  // Sign-in (public mode). The app reads who is signed in from GET /api/me, not from the
  // module's session composable. The session secret is set at start (server/plugins/startup.ts).
  auth: {
    loadStrategy: 'none'
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  }
})
