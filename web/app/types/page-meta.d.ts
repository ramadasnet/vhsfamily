declare module '#app' {
  interface PageMeta {
    /** Set to `false` for pages that don't require a signed-in user. */
    auth?: boolean
  }
}

export {}
