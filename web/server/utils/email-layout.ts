import type {Locale} from "../../shared/i18n"

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The HTML body of the app's emails: a heading, a paragraph, one button with its link written out, and small print. Takes plain text. */
export function emailHtml({locale, ...plain}: {locale: Locale; title: string; heading: string; intro: string; button: string; url: string; openLink: string; note: string; footer: string}) {
    const {title, heading, intro, button, url, openLink, note, footer} = Object.fromEntries(Object.entries(plain).map(([key, text]) => [key, escapeHtml(text)])) as typeof plain
    return `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#f6f1e8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f1e8;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#342e28;">
<tr><td style="padding:0 4px 16px;font-family:Georgia,serif;font-size:20px;font-weight:bold;color:#a04732;">VHS Family</td></tr>
<tr><td style="background:#fffdf8;border:1px solid #e8dfd0;border-radius:8px;padding:32px 28px;">
<h1 style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;line-height:1.25;color:#342e28;">${heading}</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.55;">${intro}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#a04732;border-radius:4px;"><a href="${url}" style="display:inline-block;padding:13px 24px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;">${button}</a></td></tr></table>
<p style="margin:24px 0 4px;font-size:14px;color:#716659;">${openLink}</p>
<p style="margin:0 0 24px;font-size:14px;line-height:1.5;word-break:break-all;"><a href="${url}" style="color:#a04732;">${url}</a></p>
<p style="margin:0;font-size:14px;line-height:1.55;color:#716659;">${note}</p>
</td></tr>
<tr><td style="padding:16px 4px 0;font-size:13px;line-height:1.5;color:#716659;">${footer}</td></tr>
</table>
</td></tr></table>
</body>
</html>
`
}
