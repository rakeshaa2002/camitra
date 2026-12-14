// Sending a document's file. With the backend the file goes to the server first, which checks that its content is what
// the name says; the record then points to it. The demo keeps only the file's details and fingerprint.
import { SERVER, server } from './server.ts'
import { sha256Hex } from './csv.ts'

export async function storeDocument(file) {
  if (!SERVER) return { name: file.name, size: file.size, type: file.type, sha256: await sha256Hex(await file.arrayBuffer()) }
  const { id, size, type, sha256 } = (await server.upload(file, file.name)).file
  return { id, name: file.name, size, type, sha256 }
}
// After the record is made: the demo acts out a virus scan. Calls back with true when the file can be used.
export function finishUpload(api, { docId, version }, done, fail) {
  const finish = () => { try { done(api.docs.finishScan(docId, version) === 'clean') } catch (e) { fail(e) } }
  if (SERVER) finish(); else setTimeout(finish, 1200)
}
// Opens the newest version in a new tab. `api` is the signed-in person's: it checks and logs the download.
export function openDocument(api, doc) {
  const id = doc.versions.at(-1).fileId
  if (!id) return
  api.docs.downloadLink(doc.id)
  window.open(server.fileUrl(id), '_blank', 'noopener')
}
