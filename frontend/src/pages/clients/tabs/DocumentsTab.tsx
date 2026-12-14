// Client page → Documents: the Documents screen's boxes, folders and table, locked to this client.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDb, useSession } from '../../../store/hooks.ts'
import { Empty } from '../../../components/ui.tsx'
import { can } from '../../../domain/rbac.ts'
import Library from '../../documents/Library.tsx'
import UploadModal from '../../documents/UploadModal.tsx'

export default function DocumentsTab({ entity }: { entity: any }) {
  const { db } = useDb(); const { user } = useSession(); const nav = useNavigate()
  const [uploading, setUploading] = useState(null)
  if (!can(user, 'documents.view')) return <Empty title="Not available for your role" />
  const only = db.entities.filter((e) => e.id === entity.id)
  const open = (r) => nav(r.kind === 'file' ? `/documents?entity=${entity.id}&doc=${r.id}` : `/documents?view=requests&status=open&entity=${entity.id}`)
  return (
    <div>
      <Library entity={entity.id} entities={only} onOpen={open} onUpload={(p) => setUploading({ ...p, entityId: entity.id })} />
      {uploading && <UploadModal entities={only} preset={uploading} onClose={() => setUploading(null)} />}
    </div>
  )
}
