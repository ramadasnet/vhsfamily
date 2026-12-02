import nodemailer from "nodemailer"
import {getSettings, loadSettings} from "./settings"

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

export function createMailTransport(config = getSettings()) {
    return nodemailer.createTransport(smtpOptions(config))
}
