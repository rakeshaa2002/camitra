// Client onboarding forms (domain/intake.ts): one a new client has filled in for the firm to check, and one still waiting.
import { addDays } from '../../lib/dates.ts'

export function seedClientForms(db, { today }) {
  const at = (days, h = 11) => Date.parse(`${addDays(today, -days)}T${String(h).padStart(2, '0')}:00:00+05:30`)
  const by = db.users.find((u) => u.role === 'partner')?.id
  db.clientForms = [
    {
      id: 'cf_kaveri', name: 'Suresh Rao', email: 'suresh@kaverifoods.demo', phone: '9845011122', business: 'Kaveri Foods', type: 'Partnership', docs: ['pan', 'incorporation', 'gst', 'bank'], status: 'submitted', note: '',
      details: { legalName: 'Kaveri Foods', tradeName: 'Kaveri Foods', type: 'Partnership', pan: 'AAKFK4821M', gstin: '', tan: '', cin: '', incorporatedOn: '2019-06-01', address: '14, 2nd Cross, Jayanagar 4th Block, Bengaluru 560011', city: 'Bengaluru', stateCode: '29', contactName: 'Suresh Rao', phone: '9845011122', notes: 'GST registration was applied for last week.' },
      files: { pan: { fileId: null, name: 'Kaveri PAN.pdf', size: 182000, at: at(1, 10) }, incorporation: { fileId: null, name: 'Partnership deed.pdf', size: 1240000, at: at(1, 10) }, gst: { fileId: null, name: 'GST application ARN.pdf', size: 96000, at: at(1, 10) }, bank: { fileId: null, name: 'Cancelled cheque.jpg', size: 310000, at: at(1, 10) } },
      sentBy: by, sentAt: at(3), submittedAt: at(1, 10),
      history: [{ at: at(3), by, text: 'Form sent' }, { at: at(1, 10), by: 'system', text: 'Form received' }],
    },
    { id: 'cf_nila', name: 'Nila Menon', email: 'nila@nilastudio.demo', phone: '9900123456', business: 'Nila Design Studio', type: 'Proprietorship', docs: ['pan', 'id', 'bank'], status: 'sent', note: '', details: {}, files: {}, sentBy: by, sentAt: at(2, 15), history: [{ at: at(2, 15), by, text: 'Form sent' }] },
  ]
}
