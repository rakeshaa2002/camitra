// Reads the first sheet of an Excel .xlsx file into rows of text. An .xlsx file is a zip of XML files.
// Dates come out as Excel's day numbers; readDate() in domain/taskimport.ts understands them.
const MAX = 20e6 // an unpacked part larger than this is not a task list

async function unzip(buffer) {
  const view = new DataView(buffer); const bytes = new Uint8Array(buffer)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('This is not an Excel (.xlsx) file')
  const parts = new Map()
  for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
    const [name, extra, note] = [28, 30, 32].map((o) => view.getUint16(at + o, true))
    parts.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), { packed: view.getUint16(at + 10, true) === 8, size: view.getUint32(at + 20, true), from: view.getUint32(at + 42, true) })
    at += 46 + name + extra + note
  }
  return async (name) => {
    const p = parts.get(name)
    if (!p) return ''
    const start = p.from + 30 + view.getUint16(p.from + 26, true) + view.getUint16(p.from + 28, true)
    const data = bytes.subarray(start, start + p.size)
    if (!p.packed) return new TextDecoder().decode(data)
    let text = ''; const decode = new TextDecoder()
    for await (const chunk of new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))) {
      text += decode.decode(chunk, { stream: true })
      if (text.length > MAX) throw new Error('This file is too large')
    }
    return text
  }
}
const CODES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (name ? CODES[name] ?? all : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec))))
const textOf = (xml) => plain([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))

export async function readXlsx(buffer) {
  const part = await unzip(buffer)
  const id = (await part('xl/workbook.xml')).match(/<sheet\s[^>]*r:id="([^"]+)"/)?.[1]
  const link = [...(await part('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${id}"`))
  const target = link?.match(/Target="([^"]+)"/)?.[1] || 'worksheets/sheet1.xml'
  const sheet = await part(target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  if (!sheet) throw new Error('This Excel file could not be read. Save it as CSV and try again.')
  const words = [...(await part('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  return [...sheet.matchAll(/<row[\s>][\s\S]*?<\/row>/g)].map(([row]) => {
    const out = []
    for (const [, attrs, inside = ''] of row.matchAll(/<c((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = [...(attrs.match(/r="([A-Z]+)\d/)?.[1] || '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
      const value = inside.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? ''
      if (col < 60) out[col < 0 ? out.length : col] = /t="s"/.test(attrs) ? words[value] || '' : /t="inlineStr"/.test(attrs) ? textOf(inside) : plain(value)
    }
    return Array.from(out, (x) => x ?? '')
  }).filter((r) => r.some((x) => x.trim()))
}
