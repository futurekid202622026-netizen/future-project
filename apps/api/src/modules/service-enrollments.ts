import type { TenantTx } from '@fk/db'
import {
  registrationRulesComplete,
  type ServiceRequest,
  type ServiceRequestVersion,
  type ServiceEnrollment,
  type ServiceConfirmation,
  type ServiceConfirmationBlocker,
} from '@fk/shared'

const HEAD = `SELECT id,request_id AS "requestId",request_revision::text AS "requestRevision",invoice_issue_id AS "invoiceIssueId",monthly_agreement_id AS "monthlyAgreementId",learner_id AS "learnerId",service_id AS "serviceId",group_id AS "groupId",branch_id AS "branchId",starts_on::text AS "startsOn",ends_on::text AS "endsOn",registration_rules->>'seatConfirmation' AS "seatCondition",required_invoice_id AS "requiredInvoiceId",required_payment_minor AS "requiredMinor",capacity_version_id AS "capacityVersionId",capacity_limit AS capacity,confirmed_at AS "confirmedAt",confirmed_by AS "confirmedBy",reason FROM service_enrollments WHERE request_id=$1`
const ACTIVE = `SELECT EXISTS(SELECT 1 FROM education_services s JOIN service_groups g ON g.organization_id=s.organization_id AND g.service_id=s.id JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id WHERE s.id=$1 AND g.id=$2 AND b.id=$3 AND s.status='active' AND g.status='active' AND b.status='active' AND b.deleted_at IS NULL) AS active`
const CAPACITY = `SELECT v.id,(v.definition->>'capacity')::integer AS capacity FROM service_offers o JOIN service_offer_versions v ON v.organization_id=o.organization_id AND v.offer_id=o.id WHERE o.group_id=$1 AND o.service_id=$2 AND o.branch_id=$3 AND v.status='approved' AND v.effective_from<=app.organization_today() ORDER BY v.version_number DESC LIMIT 1`
const CASH = `SELECT i.id,i.amount_minor AS "amountMinor",coalesce((SELECT sum(a.amount_minor) FROM payment_allocations a WHERE a.invoice_id=i.id),0)::bigint AS "paidMinor" FROM invoices i WHERE i.reverses_invoice_id IS NULL AND ((i.service_line=1 AND EXISTS(SELECT 1 FROM service_invoice_issues x WHERE x.id=i.service_issue_id AND x.request_id=$1)) OR EXISTS(SELECT 1 FROM service_monthly_invoice_periods p JOIN service_monthly_agreements m ON m.id=p.agreement_id AND m.organization_id=p.organization_id WHERE p.id=i.service_monthly_period_id AND m.request_id=$1 AND p.period_index=0))`
const DUPLICATE = `SELECT EXISTS(SELECT 1 FROM service_enrollment_periods WHERE learner_id=$1 AND service_id=$2 AND request_id<>$3 AND starts_on<=coalesce($5::date,'infinity'::date) AND coalesce(ends_on,'infinity'::date)>=$4::date) AS duplicate`

export async function serviceEnrollment(
  tx: TenantTx,
  requestId: string,
): Promise<ServiceEnrollment | null> {
  return (await tx.query<ServiceEnrollment>(HEAD, [requestId])).rows[0] ?? null
}
export async function serviceConfirmation(
  tx: TenantTx,
  h: ServiceRequest,
  v: ServiceRequestVersion,
  today: string,
  enrollment: ServiceEnrollment | null,
  hasInvoice: boolean,
): Promise<ServiceConfirmation> {
  const blockers: ServiceConfirmationBlocker[] = [],
    rules = v.policySnapshot?.registrationRules,
    seatCondition = rules?.seatConfirmation ?? null,
    pending =
      v.groupId === null &&
      rules?.groupSelection === 'staff_assignment' &&
      !!v.offerSnapshot?.sourceGroupId &&
      !!v.offerSnapshot.deliveryMode
  if (enrollment) blockers.push('already_confirmed')
  if (!hasInvoice) blockers.push('invoice_required')
  if (v.agreement.billingModel !== 'fixed_total' && v.agreement.billingModel !== 'monthly')
    blockers.push('fixed_total_required')
  if (!v.groupId && !pending) blockers.push('group_required')
  if (!registrationRulesComplete(rules)) blockers.push('rules_incomplete')
  const financial = (
    await tx.query<{ allowed: boolean }>(
      "SELECT app.has_permission('finance') AND app.has_permission('finance.read') AS allowed",
    )
  ).rows[0]!.allowed
  if (!financial) blockers.push('financial_access_required')
  const active = (
    await tx.query<{ active: boolean }>(ACTIVE, [
      h.serviceId,
      pending ? v.offerSnapshot!.sourceGroupId : v.groupId,
      h.branchId,
    ])
  ).rows[0]!.active
  if (!active) blockers.push('inactive_context')
  if (
    !v.startsOn ||
    (v.agreement.billingModel === 'fixed_total' && !v.endsOn) ||
    (v.endsOn && v.endsOn < v.startsOn)
  )
    blockers.push('period_ineligible')
  else if (v.endsOn && v.endsOn < today) blockers.push('period_ended')
  if (v.offerSnapshot) {
    const d = v.offerSnapshot.definition,
      row = (
        await tx.query<{ age: number }>(
          `SELECT app.completed_age_months(dob,$2::date) AS age FROM learners WHERE id=$1`,
          [h.learnerId, d.ageOn],
        )
      ).rows[0]
    if (
      !row ||
      row.age < d.minAgeMonths! ||
      (d.ageMaxMode === 'bounded' && row.age > d.maxAgeMonths!)
    )
      blockers.push('age_ineligible')
    const eligiblePeriod =
      v.agreement.billingModel === 'fixed_total'
        ? v.startsOn === d.startsOn && v.endsOn === d.endsOn
        : !!v.startsOn &&
          !!d.startsOn &&
          v.startsOn >= d.startsOn &&
          (!d.endsOn || v.startsOn <= d.endsOn) &&
          (!d.endsOn || (!!v.endsOn && v.endsOn <= d.endsOn))
    if (!eligiblePeriod)
      if (!blockers.includes('period_ineligible')) blockers.push('period_ineligible')
  } else if (!blockers.includes('rules_incomplete')) blockers.push('rules_incomplete')
  const cap = pending
    ? undefined
    : (
        await tx.query<{ id: string; capacity: number }>(CAPACITY, [
          v.groupId,
          h.serviceId,
          h.branchId,
        ])
      ).rows[0]
  let occupied: number | null = null
  if (cap && v.startsOn)
    occupied = (
      await tx.query<{ occupied: number }>(
        `SELECT app.service_group_seat_usage($1,$2::date,$3::date) AS occupied`,
        [v.groupId, v.startsOn, v.endsOn],
      )
    ).rows[0]!.occupied
  if (!cap && !pending) blockers.push('capacity_unavailable')
  else if (cap && occupied !== null && occupied >= cap.capacity) blockers.push('group_full')
  if (
    v.startsOn &&
    (
      await tx.query<{ duplicate: boolean }>(DUPLICATE, [
        h.learnerId,
        h.serviceId,
        h.id,
        v.startsOn,
        v.endsOn,
      ])
    ).rows[0]!.duplicate
  )
    blockers.push('duplicate_registration')
  const cash = (
    await tx.query<{ id: string; amountMinor: number; paidMinor: number }>(CASH, [h.id])
  ).rows[0]
  const requiredMinor =
    enrollment?.requiredMinor ??
    (seatCondition === 'before_payment'
      ? 0
      : seatCondition === 'after_payment'
        ? (cash?.amountMinor ?? null)
        : null)
  const paidMinor = cash?.paidMinor ?? 0
  if (seatCondition === 'after_payment' && (requiredMinor === null || paidMinor < requiredMinor))
    blockers.push('payment_required')
  return {
    eligible: blockers.length === 0,
    blockers,
    seatCondition,
    requiredMinor,
    paidMinor,
    capacity: cap?.capacity ?? null,
    occupied,
    available: cap && occupied !== null ? Math.max(0, cap.capacity - occupied) : null,
    capacityVersionId: cap?.id ?? null,
    paymentFollowup:
      financial &&
      !!enrollment &&
      enrollment.seatCondition === 'after_payment' &&
      paidMinor < enrollment.requiredMinor,
  }
}
