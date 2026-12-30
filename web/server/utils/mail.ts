import {getSettings, loadSettings} from "./settings"
import {optionalWorkerBinding} from "./worker-bindings"

export interface MailMessage {
    from: {name: string; email: string}
    to: string
    replyTo: string
    subject: string
    html: string
    text: string
}

const {smtp: defaults} = loadSettings(false)

export function smtpOptions(config = getSettings()) {
    const {host, port, user, secure, password} = config.smtp
    const pass = password || (host === defaults.host && user === defaults.user ? config.sharedCloudflareToken : undefined)
    return {
        host,
        port,
        secure,
        ...(!secure && {requireTLS: true}),
        auth: pass ? {user, pass} : undefined
    }
}

/**
 * Returns the function that sends an email, or null when this server can't send any: the Worker uses its
 * `EMAIL` binding, Bun the SMTP settings. Development has a public dummy sign-in, so it only sends with an
 * explicit `VHS_smtp_password`, never with the shared Cloudflare token.
 */
export function mailSender(): ((message: MailMessage) => Promise<unknown>) | null {
    if (!publicRuntimeConfig().mailFrom) return null
    if (import.meta.preset === "cloudflare-module") {
        const binding = optionalWorkerBinding("EMAIL")
        return binding ? (message) => binding.send(message) : null
    }
    const config = getSettings()
    const options = smtpOptions(config)
    if (!options.auth || (import.meta.dev && !config.smtp.password)) return null
    return async ({from, ...message}) => {
        const {default: nodemailer} = await import("nodemailer")
        const transport = nodemailer.createTransport({...options, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000})
        return transport.sendMail({...message, from: {name: from.name, address: from.email}})
    }
}
