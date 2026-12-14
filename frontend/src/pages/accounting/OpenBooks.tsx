// Starts a client's books: the form, and what people see on a client whose books are not opened yet.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, Plus } from 'lucide-react'
import { useApi, useRun, useSession, useToday } from '../../store/hooks.ts'
import { Button, Empty, Field, Modal, Toggle } from '../../components/ui.tsx'
import { can } from '../../domain/rbac.ts'
import { fyOf } from '../../lib/dates.ts'

export function OpenBooksForm({ clients, onClose }: { clients: any[]; onClose: () => void }) {
  const api = useApi(); const run = useRun(); const nav = useNavigate(); const today = useToday()
  const [id, setId] = useState(clients[0].id); const [inventory, setInventory] = useState(false)
  const open = () => { if (run(() => api.accounting.openBooks(id, { inventory }), 'Books opened')) { onClose(); nav(`/accounting/${id}`) } }
  return (
    <Modal title="Open client books" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={open}>Open books</Button></>}>
      <Field label="Client"><select className="select" value={id} disabled={clients.length === 1} onChange={(e) => setId(e.target.value)}>{clients.map((e) => <option key={e.id} value={e.id}>{e.tradeName}</option>)}</select></Field>
      <label className="row small mt"><Toggle on={inventory} label="Keeps stock" onChange={setInventory} /> This client keeps stock</label>
      <p className="small muted mt">Starts {fyOf(today).label} with a standard chart of accounts.</p>
    </Modal>
  )
}

export function BooksNotOpened({ client }: { client: any }) {
  const { user } = useSession(); const [adding, setAdding] = useState(false)
  const may = can(user, 'accounting.approve')
  return (
    <>
      <Empty icon={BookOpen} title={`The books of ${client.tradeName} are not opened yet`}>
        {may ? 'Opening them adds a standard chart of accounts for this year.' : 'A manager or partner can open them.'}
        {may && <div className="mt"><Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Open books</Button></div>}
      </Empty>
      {adding && <OpenBooksForm clients={[client]} onClose={() => setAdding(false)} />}
    </>
  )
}
