// Builds the complete demo database relative to `today`, deterministically.
import { todayIso, fyOf, prevFy } from '../../lib/dates.ts'
import { buildFirm, buildUsers, buildHolidays } from './firm.ts'
import { buildEntities, buildEngagements } from './entities.ts'
import { seedGrowth } from './growth.ts'
import { seedWork } from './work.ts'
import { seedPeople } from './people.ts'
import { seedBilling } from './billing.ts'
import { seedSharma } from './books-sharma.ts'
import { seedBluepeak } from './books-bluepeak.ts'
import { seedSundaram } from './books-sundaram.ts'
import { seedFirmBooks } from './books-firm.ts'
import { seedDocuments, seedComms, seedNotifications } from './comms.ts'
import { seedAdmin } from './admin.ts'
import { seedTrade } from './trade.ts'
import { seedAudit } from './audit.ts'
import { seedControls } from './controls.ts'
import { seedTax } from './tax.ts'
import { seedPractice } from './practice.ts'
import { seedMovement } from './movement.ts'
import { seedHrms } from './hrms.ts'
import { seedEmployees } from './employees.ts'
import { seedLifecycle } from './lifecycle.ts'
import { seedApplicability } from './applicability.ts'
import { seedDocumentExtras } from './documents.ts'
import { seedMessages } from './messages.ts'
import { seedAgreements } from './agreements.ts'
import { seedEsign } from './esign.ts'
import { seedQueries } from './queries.ts'
import { seedTaxRecords } from './taxrecords.ts'
import { seedErp } from './erp.ts'

import { seedClientForms } from './forms.ts'
import { seedExtras } from './extras.ts'

export const SEED_VERSION = 33

export function buildSeed(today = todayIso()) {
  const curFy = fyOf(today)
  const pfy = prevFy(curFy)
  const { entities, firmEntity } = buildEntities(today)
  const db: any = {
    meta: { version: SEED_VERSION, seededOn: today, createdAt: Date.now(), updatedAt: Date.now(), tenantId: 't_iyermenon' },
    firm: buildFirm(), users: buildUsers(today), holidays: buildHolidays(curFy), entities, firmEntity,
    engagements: [], obligations: [], tasks: [], docRequests: [], documents: [], docFolders: [], communications: [], notifications: [],
    leads: [], spamLeads: [], invoices: [], extraWork: [], timesheets: [], attendance: [], attendanceCorrections: [], leaves: [], staffAssets: [], employees: [], employeeDocs: [], performance: [],
    books: { settings: {}, accounts: [], journals: [], items: [], counters: {}, bank: {}, gst2b: {} },
    portalLinks: [], audit: [], webhooks: [], idempotency: {}, rateLimits: {}, supportGrants: [], backups: [], restoreDrills: [],
    handovers: [], conflicts: [], overrides: [], site: { pages: [] }, settings: {}, metricsHistory: [],
  }
  db.engagements = buildEngagements(entities, today)
  seedGrowth(db, { today })
  const { focus } = seedWork(db, { curFy, today })
  seedPeople(db, { curFy, today })
  seedBilling(db, { curFy, today })
  seedSharma(db, { prevFy: pfy, curFy, today })
  seedBluepeak(db, { prevFy: pfy, curFy, today })
  seedSundaram(db, { prevFy: pfy, curFy, today })
  seedFirmBooks(db, { curFy, today })
  seedTrade(db, { today })
  seedAudit(db, { today })
  seedControls(db, { curFy, prevFy: pfy, today })
  seedTax(db, { today })
  seedDocuments(db, { curFy, today, focus })
  seedComms(db, { today, focus })
  seedNotifications(db, { today })
  seedAdmin(db, { today })
  seedPractice(db, { today })
  seedMovement(db, { today })
  seedHrms(db, { today })
  seedEmployees(db, { today })
  seedLifecycle(db, { today })
  seedApplicability(db, { today })
  seedDocumentExtras(db, { today })
  seedMessages(db)
  seedAgreements(db, { today })
  seedEsign(db, { today })
  seedQueries(db, { today })
  seedTaxRecords(db, { today })
  seedErp(db, { today })
  seedClientForms(db, { today })
  seedExtras(db, { today })
  db.meta.focusMonth = focus
  return db
}
