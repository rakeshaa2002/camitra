// Staff upload. A file can answer a client request (then its folder, category and period come from the request and
// the reminders stop) or be filed directly. It is checked first, and someone else verifies it.
import { useState } from 'react'
import { Upload } from 'lucide-react'
import { useApi, useDb, useToast, api as rawApi } from '../../store/hooks.ts'
import { Modal, Field, Button } from '../../components/ui.tsx'
import { ALLOWED_EXT, CATEGORIES, MAX_MB, OPEN_REQ, checkUpload, folderList } from '../../domain/documents.ts'
import { SERVER } from '../../lib/server.ts'
import { finishUpload, storeDocument } from '../../lib/uploads.ts'

export default function UploadModal({ entities, preset, onClose }: { entities: any; preset: any; onClose: any }) {
  const { db } = useDb(); const api = useApi(); const toast = useToast()
  const [file, setFile] = useState(null); const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ entityId: preset.entityId || '', requestId: '', title: '', folder: preset.folder || '', category: '', period: '', expiresOn: '' })
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const requests = db.docRequests.filter((r) => r.entityId === f.entityId && OPEN_REQ.includes(r.status))
  const request = requests.find((r) => r.id === f.requestId)
  const check = file ? checkUpload(file) : null
  const ready = check?.ok && f.entityId && (request || (f.title.trim() && f.folder && f.category)) && !busy
  const nameOf = (x) => (x ? x.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ') : '')
  // suggest a name from the file, and update it if another file is picked, but keep a name that was typed
  const pick = (chosen) => { if (!f.title.trim() || f.title === nameOf(file)) set({ title: nameOf(chosen) }); setFile(chosen || null) }
  const send = async () => {
    setBusy(true)
    try {
      const r = api.docs.upload({
        entityId: f.entityId, file: await storeDocument(file), expiresOn: f.expiresOn || null,
        ...(request ? { requestId: request.id } : { title: f.title.trim(), folder: f.folder, category: f.category, period: f.period.trim() }),
      })
      if (!SERVER) toast('Uploaded — running the virus scan…', 'info')
      finishUpload(rawApi, r, (ok) => toast(ok ? `${SERVER ? 'Uploaded' : 'Scan clean'} — someone else can now verify the file` : 'File blocked by the virus scan', ok ? 'ok' : 'bad'), (e) => toast(e.message, 'bad'))
      onClose()
    } catch (e) { toast(e.message || 'The file could not be read', 'bad'); setBusy(false) }
  }
  return (
    <Modal title="Upload a file" size="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={Upload} disabled={!ready} onClick={send}>{busy ? 'Uploading…' : 'Upload file'}</Button></>}>
      <div className="form-grid">
        <Field label="File" hint={`up to ${MAX_MB} MB`} error={check && !check.ok ? check.reason : ''}><input type="file" className="input" accept={ALLOWED_EXT.map((x) => `.${x}`).join(',')} onChange={(e) => pick(e.target.files?.[0])} /></Field>
        <Field label="Client"><select className="select" value={f.entityId} onChange={(e) => set({ entityId: e.target.value, requestId: '' })}><option value="">Choose…</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
        {requests.length > 0 && <Field label="Is this a document you requested?" className="span2"><select className="select" value={f.requestId} onChange={(e) => set({ requestId: e.target.value })}><option value="">No, file it separately</option>{requests.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select></Field>}
        {!request && <>
          <Field label="Document name"><input className="input" maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. TDS challan" /></Field>
          <Field label="Folder"><select className="select" value={f.folder} onChange={(e) => set({ folder: e.target.value })}><option value="">Choose…</option>{folderList(db).map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Category"><select className="select" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">Choose…</option>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Period" hint="optional"><input className="input" maxLength={40} value={f.period} onChange={(e) => set({ period: e.target.value })} placeholder="e.g. Oct 2026 or FY 2025-26" /></Field>
        </>}
        <Field label="Expiry date" hint="optional"><input type="date" className="input" value={f.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} /></Field>
      </div>
      <p className="tiny faint mt">{request ? 'The request moves to "To review" after the scan, and reminders to the client stop. ' : ''}Someone else must verify a file you upload.{!SERVER && ' Demo: the file’s details and fingerprint are saved in this browser, not the file itself.'}</p>
    </Modal>
  )
}
