// Communication (Practice OS 07): client, team and direct chats with calls, and emails. Queries have their own screen.
import { Navigate, useSearchParams } from 'react-router-dom'
import { useSession } from '../../store/hooks.ts'
import { Empty } from '../../components/ui.tsx'
import { can } from '../../domain/rbac.ts'
import Messages from './Messages.tsx'

export default function Comms() {
  const [sp] = useSearchParams(); const { user } = useSession()
  const staff = can(user, 'comms.view')
  if (!staff && !can(user, 'chat.use')) return <Empty title="Not available for your role" />
  // older notifications link to a Client queries tab here; ?tab=team links open Messages
  if (staff && sp.get('tab') === 'queries') return <Navigate replace to={sp.get('q') ? `/comms?c=query:${sp.get('q')}` : '/queries'} />
  return <Messages />
}
