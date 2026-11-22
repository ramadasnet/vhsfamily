export default defineEventHandler(async (event) => {
  const { user } = await requireUser(event)
  const providers = listImportProviders()
  return Promise.all(
    providers.map(async p => ({
      ...p,
      connected: await getImportProvider(p.id).isConnected(user.id),
      connectUrl: `/auth/${p.id.replace('_', '-')}`,
    })),
  )
})
