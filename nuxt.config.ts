import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },

  devServer: {
    port: 3003,
  },

  modules: ['@nuxthub/core', 'nuxt-auth-utils'],

  css: ['~/assets/css/main.css'],

  vite: {
    plugins: [tailwindcss()],
  },

  app: {
    head: {
      title: 'VHS Family',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Your family videos, streamed like a movie night.' },
        { name: 'theme-color', content: '#141414' },
      ],
    },
  },

  // Cloudflare: D1 (SQLite) for relational data, R2 for video/image storage.
  // In local dev NuxtHub emulates both (SQLite file + filesystem blob) under `.data/`.
  hub: {
    db: {
      dialect: 'sqlite',
      casing: 'snake_case',
    },
    // Local dev: files on disk under `.data/blob` (overridden with R2 in production below).
    blob: {
      driver: 'fs',
      dir: '.data/blob',
    },
  },

  // Production bindings. Fill in the IDs after creating the resources:
  //   bunx wrangler d1 create vhsfamily-db
  //   bunx wrangler r2 bucket create vhsfamily-media
  $production: {
    hub: {
      db: {
        dialect: 'sqlite',
        driver: 'd1',
        casing: 'snake_case',
        connection: {
          databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID || '<d1-database-id>',
        },
      },
      blob: {
        driver: 'cloudflare-r2',
        binding: 'BLOB',
        bucketName: process.env.CLOUDFLARE_R2_BUCKET || 'vhsfamily-media',
      },
    },
  },

  nitro: {
    preset: 'cloudflare_module',
    cloudflare: {
      deployConfig: true,
      nodeCompat: true,
    },
  },

  runtimeConfig: {
    // Sealed-cookie session password (>= 32 chars). Set NUXT_SESSION_PASSWORD in production.
    session: {
      name: 'vhs-session',
      password: '',
      maxAge: 60 * 60 * 24 * 30,
    },
    // nuxt-auth-utils reads NUXT_OAUTH_<PROVIDER>_CLIENT_ID / _CLIENT_SECRET
    oauth: {
      google: { clientId: '', clientSecret: '', redirectURL: '' },
      microsoft: { clientId: '', clientSecret: '', tenant: 'common', redirectURL: '' },
      x: { clientId: '', clientSecret: '', redirectURL: '' },
    },
    // Google Photos Picker import (separate consent from login, uses same Google OAuth client)
    googlePhotos: {
      clientId: '',
      clientSecret: '',
    },
    openrouter: {
      apiKey: '',
      imageModel: 'google/gemini-2.5-flash-image',
      textModel: 'google/gemini-2.5-flash',
    },
    public: {
      appName: 'VHS Family',
      siteUrl: 'http://localhost:3003',
    },
  },

  typescript: {
    strict: true,
    typeCheck: false,
  },
})
