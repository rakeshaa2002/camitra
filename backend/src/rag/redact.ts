// Hides identifiers before text leaves for Google's AI service: GSTIN, PAN, Aadhaar, IFSC, account and card numbers,
// mobile numbers and email addresses. The free Gemini tier may keep what it is sent, so none of these are ever sent.
const RULES: [RegExp, string][] = [
  [/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/gi, '[GSTIN]'], // before PAN, which it contains
  [/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[PAN]'],
  [/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, '[IFSC]'],
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]'],
  [/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[Aadhaar]'],
  [/(\+91[\s-]?)?\b[6-9]\d{9}\b/g, '[mobile]'],
  [/\b\d{9,18}\b/g, '[number]'], // bank accounts and other long numbers
]
export const redact = (text: string): string => RULES.reduce((t, [re, to]) => t.replace(re, to), text || '')
