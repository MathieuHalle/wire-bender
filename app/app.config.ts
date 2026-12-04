// Nuxt UI theme (from https://ui.nuxt.com/theme): indigo primary, neutral greys. Icons stay
// Nuxt UI's defaults (Lucide), like the app's own.
//
// `wirebender.nav`: navigation entries an app that extends this one as a Nuxt layer adds to
// the sidebar, without replacing the layout (layers merge their app configs, lists joined).
// `main`: under "Explore", for everyone, guests included; `foot`: at the sidebar's foot.
// Each is `{ label, to, icon?, external? }`; what does not fit is left out
// (app/utils/nav.ts `navLinks`). Empty here: this app has no pages of its own to add.
// `help: false` takes the built-in "Help & docs" entry out of the sidebar's foot (for an app
// whose own footer or pages do that job); anything else keeps it.
//
// `wirebender.sitemap`: same-site paths of that app's own public pages (`/terms`, `/guides`)
// for `/sitemap.xml`, after the start page and the browse pages (server/utils/sitemap.ts
// `sitemapExtra`; the server reads this config too). Empty here.
import type { NavLink } from './utils/nav'

export default defineAppConfig({
  ui: {
    colors: {
      primary: 'indigo',
      neutral: 'neutral'
    }
  },
  wirebender: {
    nav: {
      main: [] as NavLink[],
      foot: [] as NavLink[],
      help: true as boolean
    },
    sitemap: [] as string[]
  }
})
