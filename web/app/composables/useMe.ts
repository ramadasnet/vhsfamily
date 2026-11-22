import type { MeResponse } from '~~/shared/types'

/** Current user, family, plan limits & usage. Shared across the app. */
export function useMe() {
  const { loggedIn } = useUserSession()
  // `useRequestFetch` forwards the session cookie during SSR.
  const requestFetch = useRequestFetch()
  const asyncData = useAsyncData<MeResponse | null>(
    'me',
    () => (loggedIn.value ? requestFetch<MeResponse>('/api/me') : Promise.resolve(null)),
    { watch: [loggedIn] },
  )

  const me = asyncData.data
  const family = computed(() => me.value?.family ?? null)
  const limits = computed(() => me.value?.limits ?? null)
  const usage = computed(() => me.value?.usage ?? null)
  const isPremium = computed(() => me.value?.family.plan === 'premium')
  const isOwner = computed(() => me.value?.user.role === 'owner')

  const albumsLeft = computed(() => {
    if (!limits.value || !usage.value) return null
    if (limits.value.maxAlbums === null) return Infinity
    return Math.max(0, limits.value.maxAlbums - usage.value.albums)
  })
  const videosLeft = computed(() => {
    if (!limits.value || !usage.value) return null
    if (limits.value.maxVideos === null) return Infinity
    return Math.max(0, limits.value.maxVideos - usage.value.videos)
  })

  return { ...asyncData, me, family, limits, usage, isPremium, isOwner, albumsLeft, videosLeft }
}
