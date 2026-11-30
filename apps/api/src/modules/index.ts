import { guardianPickupRouter } from './guardian-pickup'
import { timetableRouter } from './timetable'
import { weeklyTimetableRouter } from './weekly-timetable'
import { announcementsRouter } from './announcements'
import type { Router } from 'express'
import { authenticate } from '../auth/middleware'
import { attendanceRouter } from './attendance'
import { auditRouter } from './audit'
import { behaviorRouter } from './behavior'
import { branchesRouter } from './branches'
import { classesRouter } from './classes'
import { contractsRouter } from './contracts'
import { dashboardRouter } from './dashboard'
import { evaluationsRouter } from './evaluations'
import { educationStagesRouter } from './education-stages'
import { filesRawRouter, filesRouter } from './files'
import { financeRouter } from './finance'
import { financeLedgerAccountsRouter } from './finance-ledger-accounts'
import { serviceInvoicesRouter } from './service-invoices'
import { serviceMonthlyInvoicesRouter } from './service-monthly-invoices'
import { lmsRouter } from './lms'
import { meetingsRouter } from './meetings'
import { payrollRouter } from './payroll'
import { portalRouter } from './portal'
import { reportsRouter } from './reports'
import { studentsRouter } from './students'
import { guardianNurseryRightsRouter } from './guardian-nursery-rights'
import { learnersRouter } from './learners'
import { learnerRegistryRouter } from './learner-registry'
import { notificationCenterRouter } from './notification-center'
import { learnerFamilyRouters } from './learner-family'
import { teachersRouter } from './teachers'
import { transportRouter } from './transport'
import { usersRouter } from './users'
import { rolesRouter } from './roles'
import { serviceScopesRouter } from './service-scopes'
import { servicePoliciesRouter } from './service-policies'
import { serviceRequestsRouter } from './service-requests'
import { serviceOffersRouter } from './service-offers'
import { supervisionRouters } from './supervision'
import { staffServiceAssignmentsRouter } from './staff-service-assignments'
import { cmsRouter, publicSiteRouter } from './site'
import type { ModuleDeps } from './deps'

/** Mounts every feature module under /api. All of them require a signed-in person. */
export function registerModules(api: Router, deps: ModuleDeps): void {
  const authed = authenticate({
    db: deps.db,
    signer: deps.services.signer,
    revocations: deps.services.auth.revocations,
  })
  // The signed-link download is the only file route that is not behind a session.
  const contracts = contractsRouter(deps)
  api.use('/files', filesRawRouter(deps))
  api.use('/public', contracts.publicRouter)
  api.use('/public', publicSiteRouter(deps))
  api.use('/cms', authed, cmsRouter(deps))
  api.use('/notifications', authed, notificationCenterRouter(deps))
  api.use('/announcements', authed, announcementsRouter(deps))
  api.use('/timetable/plans', authed, weeklyTimetableRouter(deps))
  api.use('/timetable', authed, timetableRouter(deps))
  api.use('/branches', authed, branchesRouter(deps))
  api.use('/files', authed, filesRouter(deps))
  const supervision = supervisionRouters(deps)
  api.use('/supervision', authed, supervision.personal)
  api.use('/users/:id/supervision', authed, supervision.admin)
  api.use('/users', authed, usersRouter(deps))
  api.use('/roles', authed, rolesRouter(deps))
  api.use('/services/:serviceId/policies', authed, servicePoliciesRouter(deps))
  api.use('/services/:serviceId/groups/:groupId/offer', authed, serviceOffersRouter(deps))
  api.use('/services', authed, serviceScopesRouter(deps))
  api.use('/pickup', authed, guardianPickupRouter(deps))
  api.use('/learners/:id/service-requests', authed, serviceRequestsRouter(deps))
  api.use('/users/:id/service-assignments', authed, staffServiceAssignmentsRouter(deps))
  api.use('/classes', authed, classesRouter(deps))
  api.use('/education-stages', authed, educationStagesRouter(deps))
  api.use('/students', authed, studentsRouter(deps))
  api.use('/students', authed, guardianNurseryRightsRouter(deps))
  api.use('/learners/scoped', authed, learnerRegistryRouter(deps))
  const family = learnerFamilyRouters(deps)
  api.use('/family', authed, family.directory)
  api.use('/learners', authed, family.learners)
  api.use('/learners', authed, learnersRouter(deps))
  api.use('/students', authed, contracts.authed)
  api.use('/share-links', authed, contracts.links)
  api.use('/attendance', authed, attendanceRouter(deps))
  api.use('/evaluations', authed, evaluationsRouter(deps))
  api.use('/behavior', authed, behaviorRouter(deps))
  api.use('/finance', authed, financeRouter(deps))
  api.use('/finance/ledger-accounts', authed, financeLedgerAccountsRouter(deps))
  api.use('/finance/service-invoices', authed, serviceInvoicesRouter(deps))
  api.use('/finance/service-monthly-invoices', authed, serviceMonthlyInvoicesRouter(deps))
  api.use('/payroll', authed, payrollRouter(deps))
  api.use('/lms', authed, lmsRouter(deps))
  api.use('/meetings', authed, meetingsRouter(deps))
  api.use('/transport', authed, transportRouter(deps))
  api.use('/teachers', authed, teachersRouter(deps))
  api.use('/dashboard', authed, dashboardRouter(deps))
  api.use('/reports', authed, reportsRouter(deps))
  api.use('/audit', authed, auditRouter(deps))
  api.use('/portal', authed, portalRouter(deps))
}
