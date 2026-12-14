// Sends email through the SMTP server named in .env (for Gmail: smtp.gmail.com, port 465, and an app password).
// Without SMTP_HOST nothing is sent, and the app shows the link to pass on by hand.
import nodemailer from 'nodemailer'
import type { Transporter } from 'nodemailer'
import { appUrl } from './config.ts'

type Mail = { to: string; subject: string; text: string; html?: string; fromName?: string }
let transport: Transporter | null = null
let sent: { to: string; subject: string; text: string }[] | null = null // tests set this to see what would be sent
export const mailOn = () => !!(sent || process.env.SMTP_HOST)
export const catchMail = (list: { to: string; subject: string; text: string }[] | null) => { sent = list }

function connection() {
  const port = Number(process.env.SMTP_PORT || 465)
  return transport ||= nodemailer.createTransport({
    host: process.env.SMTP_HOST, port, secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  })
}

// Resolves to true when the mail server took the message, false when email is off. Throws when it fails.
export async function sendMail({ to, subject, text, html, fromName }: Mail): Promise<boolean> {
  if (sent) { sent.push({ to, subject, text }); return true }
  if (!process.env.SMTP_HOST) return false
  const address = process.env.MAIL_FROM || process.env.SMTP_USER || ''
  await connection().sendMail({ from: { name: (fromName || 'CA Firm OS').replace(/[\r\n"<>]/g, ''), address }, to, subject: subject.replace(/[\r\n]/g, ' '), text, html, disableFileAccess: true, disableUrlAccess: true })
  return true
}

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export { appUrl }
// For an email that goes out after a change is saved. A failed one does not undo the change: the link is shown instead.
export async function tryMail(mail: Mail): Promise<{ emailed: boolean; emailError?: string }> {
  try { return { emailed: await sendMail(mail) } } catch (e) {
    console.error('[mail]', (e as Error).message)
    return { emailed: false, emailError: 'The email could not be sent. Copy the details below and send them yourself.' }
  }
}
// A short email with one button.
function letter({ to, subject, firm, name, lines, button, link, after }: { to: string; subject: string; firm: string; name: string; lines: string[]; button: string; link: string; after: string }): Mail {
  const first = name.split(' ')[0]
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:520px">
<p>Dear ${esc(first)},</p>
${lines.map((l) => `<p>${esc(l)}</p>`).join('\n')}
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#0f766e;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">${esc(button)}</a></p>
<p style="font-size:13px;color:#6b7280">${esc(after)}<br>If the button does not work, copy this link: ${esc(link)}</p>
<p>${esc(firm)}</p></div>`
  return { to, subject, text: [`Dear ${first},`, ...lines, `${button}:\n${link}`, after, firm].join('\n\n'), html, fromName: firm }
}
// The form a new joiner fills in. `note` is what HR asked them to change.
export function joiningForm({ firm, name, email, position, joinDate, note, link, days }: { firm: string; name: string; email: string; position: string; joinDate: string; note?: string; link: string; days: number }): Mail {
  const on = joinDate ? ` on ${new Date(joinDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}` : ''
  return letter({
    to: email, firm, name, link, subject: note ? `Please update your joining form for ${firm}` : `Your joining form for ${firm}`, button: note ? 'Update the form' : 'Fill in the form',
    lines: note ? [`${firm} has looked at your joining form and needs a change:`, note] : [`Welcome to ${firm}! You are joining as ${position}${on}.`, 'Please fill in your details and upload your documents. Keep these ready: a photo, ID and address proof, PAN card, a cancelled cheque or passbook, and your qualification certificate.'],
    after: `The link works for ${days} days and is only for you, so please do not forward it. After we check your details you will get your staff sign-in.`,
  })
}
// A new client's onboarding form, or a request to change it.
export function clientForm({ firm, name, email, docs, note, link, days }: { firm: string; name: string; email: string; docs: string[]; note?: string; link: string; days: number }): Mail {
  return letter({
    to: email, firm, name, link, subject: note ? `Please update your onboarding form for ${firm}` : `Your onboarding form for ${firm}`, button: note ? 'Update the form' : 'Fill in the form',
    lines: note ? [`${firm} has looked at your onboarding form and needs a change:`, note] : [`Thank you for choosing ${firm}. To set you up as our client, please fill in your business details and upload these documents:`, ...docs.map((d) => `• ${d}`)],
    after: `The link works for ${days} days and is only for you, so please do not forward it. After we check your details we will set up your client portal.`,
  })
}
// A new staff member's email and password. It goes to the address their joining form went to, because the work email may be new.
export const staffSignIn = ({ to, firm, name, email, password }: { to: string; firm: string; name: string; email: string; password: string }): Mail => letter({
  to, firm, name, link: `${appUrl()}/#/login?email=${encodeURIComponent(email)}`, subject: `Your staff sign-in for ${firm}`, button: 'Sign in',
  lines: ['Your details and documents are verified, and your staff account is ready.', `Email: ${email}`, `Password: ${password}`],
  after: 'Keep this password private. You can change it after you sign in: click your name, then Change password.',
})

// The email a client gets with their portal sign-in link.
export function portalInvite({ firm, name, email, link }: { firm: string; name: string; email: string; link: string }): Mail {
  const first = name.split(' ')[0]
  const text = `Dear ${first},

${firm} has opened a client portal for you. In it you can upload documents, approve returns, see your filings and bills, and message us.

1. Open this link and choose your password (it works once, within 72 hours):
${link}

2. After that, sign in with your email ${email} and that password.

If you did not expect this email, you can ignore it.

${firm}`
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:520px">
<p>Dear ${esc(first)},</p>
<p><b>${esc(firm)}</b> has opened a client portal for you. In it you can upload documents, approve returns, see your filings and bills, and message us.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#0f766e;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Choose your password</a></p>
<p style="font-size:13px;color:#6b7280">The button works once, within 72 hours. After that, sign in with your email <b>${esc(email)}</b> and your password.<br>If the button does not work, copy this link: ${esc(link)}</p>
<p>${esc(firm)}</p></div>`
  return { to: email, subject: `Your client portal with ${firm}`, text, html, fromName: firm }
}
