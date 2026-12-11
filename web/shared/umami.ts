/** Global function name Umami calls (via data-before-send) before sending any payload. */
export const umamiBeforeSendName = "vhsUmamiBeforeSend"

/**
 * Inline script (plain JS, runs before the deferred Umami tracker) that keeps secrets and
 * private library data out of analytics: invite tokens are redacted from URLs and referrers,
 * query strings and hashes are dropped (e.g. ?redirect=/invite/<token>), and private video /
 * album titles are replaced by generic labels. Any failure drops the payload instead of leaking it.
 */
export const umamiBeforeSendScript = `window.${umamiBeforeSendName} = function (type, payload) {
  try {
    var origin = window.location.origin
    var clean = function (value) {
      if (typeof value !== "string" || !value) return value
      var url = new URL(value, origin)
      var path = url.pathname.replace(/(^|\\/)invite\\/[^/]+/gi, "$1invite/[token]")
      if (!/^[a-z][a-z\\d+.-]*:/i.test(value)) return path
      return url.origin === "null" ? "" : url.origin + path
    }
    var result = Object.assign({}, payload)
    if ("url" in result) result.url = clean(result.url)
    if ("referrer" in result) result.referrer = clean(result.referrer)
    var path = new URL(result.url || "/", origin).pathname
    if (/^\\/watch\\/[^/]/i.test(path)) result.title = "Video"
    else if (/^\\/albums\\/[^/]/i.test(path)) result.title = "Album"
    return result
  } catch (error) {
    return false
  }
}`
