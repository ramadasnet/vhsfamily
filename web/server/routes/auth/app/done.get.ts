/**
 * Last stop of the desktop app sign-in: issues a one-time code and hands it
 * to the app through the `vhsfamily://` deep link. The page also shows the
 * code so it can be pasted manually when the protocol handoff fails.
 */
export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event)
  const code = await issueAppCode(session.user.id)
  const state = getCookie(event, APP_STATE_COOKIE)
  if (state) deleteCookie(event, APP_STATE_COOKIE, {path: '/'})
  const deepLink = `vhsfamily://auth?code=${encodeURIComponent(code)}${state ? `&state=${encodeURIComponent(state)}` : ''}`
  const escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

  setHeader(event, 'content-type', 'text/html; charset=utf-8')
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VHS Ripper sign-in</title>
<body style="margin:0;background:#141414;color:#f5f5f5;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh">
  <main style="max-width:26rem;text-align:center;padding:2rem">
    <h1 style="font-size:1.4rem">Return to VHS Ripper</h1>
    <p style="color:#a3a3a3">Click below to finish signing in. If nothing happens, copy the code and paste it in the app.</p>
    <p><a href="${deepLink}" style="display:inline-block;background:#e50914;color:#fff;padding:.8rem 1.6rem;border-radius:.5rem;text-decoration:none;font-weight:600">Open VHS Ripper</a></p>
    <code style="display:block;word-break:break-all;background:#262626;border-radius:.5rem;padding:.8rem;font-size:.75rem;user-select:all">${escaped}</code>
  </main>
  <script>location.href = ${JSON.stringify(deepLink)}</script>
</body>
</html>`
})
