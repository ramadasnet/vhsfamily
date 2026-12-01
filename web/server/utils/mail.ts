import nodemailer from "nodemailer"
import {getSettings} from "./settings"

const defaultHost = "smtp.mx.cloudflare.net"
const defaultUser = "api_token"

export function smtpOptions(config = getSettings()) {
    const host = config.VHS_SMTP_HOST || defaultHost
    const user = config.VHS_SMTP_USER || defaultUser
    const pass = config.VHS_SMTP_PASSWORD || (host === defaultHost && user === defaultUser ? config.CLOUDFLARE_API_TOKEN : undefined)
    const secure = config.VHS_SMTP_SECURE !== "false"
    return {
        host,
        port: Number(config.VHS_SMTP_PORT || 465),
        secure,
        ...(!secure && {requireTLS: true}),
        auth: pass ? {user, pass} : undefined
    }
}

export function createMailTransport(config = getSettings()) {
    return nodemailer.createTransport(smtpOptions(config))
}
