import type { TenantTx } from '@fk/db'
import type {
  ServiceGroupAssignment,
  ServiceGroupAssignmentBlocker,
  ServiceGroupAssignmentOption,
  ServiceOfferDefinition,
  ServiceRequestDetail,
} from '@fk/shared'
import { conflictError } from '../http/kit'

const ASSIGNMENT = `SELECT id,enrollment_id AS "enrollmentId",request_id AS "requestId",request_revision::text AS "requestRevision",group_id AS "groupId",group_name AS "groupName",delivery_mode AS "deliveryMode",starts_on::text AS "startsOn",ends_on::text AS "endsOn",capacity_version_id AS "capacityVersionId",capacity_limit AS capacity,assigned_at AS "assignedAt",assigned_by AS "assignedBy",reason FROM service_group_assignments WHERE request_id=$1`

export async function serviceGroupAssignment(
  tx: TenantTx,
  requestId: string,
): Promise<ServiceGroupAssignment | null> {
  return (await tx.query<ServiceGroupAssignment>(ASSIGNMENT, [requestId])).rows[0] ?? null
}

export function requireAwaitingAssignment(detail: ServiceRequestDetail) {
  if (
    !detail.enrollment ||
    detail.enrollment.groupId !== null ||
    detail.groupAssignment ||
    detail.current.policySnapshot?.registrationRules?.groupSelection !== 'staff_assignment' ||
    !detail.current.offerSnapshot?.sourceGroupId ||
    !detail.current.offerSnapshot.deliveryMode
  )
    throw conflictError('Confirm a registration awaiting group assignment before choosing a group')
}

type Candidate = {
  groupId: string
  groupName: string
  deliveryMode: 'in_person' | 'online'
  active: boolean
  capacityVersionId: string | null
  definition: ServiceOfferDefinition | null
  ageMonths: number | null
  occupied: number | null
}

// Destination plans supply operational eligibility and capacity only. The saved
// request remains the sole source of financial agreement and payment rules.
const CANDIDATES = `SELECT g.id AS "groupId",g.name AS "groupName",g.delivery_mode AS "deliveryMode",
  s.status='active' AND b.status='active' AND b.deleted_at IS NULL AND g.status='active' AS active,
  v.id AS "capacityVersionId",v.definition,
  app.completed_age_months(l.dob,(v.definition->>'ageOn')::date) AS "ageMonths",
  CASE WHEN v.id IS NOT NULL THEN app.service_group_seat_usage(g.id,$5::date,$6::date) END AS occupied
FROM service_groups g
JOIN education_services s ON s.organization_id=g.organization_id AND s.id=g.service_id
JOIN branches b ON b.organization_id=g.organization_id AND b.id=g.branch_id
JOIN learners l ON l.id=$3
LEFT JOIN LATERAL (
  SELECT ov.id,ov.definition FROM service_offers o
  JOIN service_offer_versions ov ON ov.organization_id=o.organization_id AND ov.offer_id=o.id
  WHERE o.group_id=g.id AND o.service_id=g.service_id AND o.branch_id=g.branch_id
    AND ov.status='approved' AND ov.effective_from<=app.organization_today()
  ORDER BY ov.version_number DESC LIMIT 1
) v ON true
WHERE g.service_id=$1 AND g.branch_id=$2
  AND ($4::uuid IS NULL OR g.id=$4)
  AND ($4::uuid IS NOT NULL OR g.status='active')
  AND ($7::uuid IS NULL OR g.id<$7)
ORDER BY g.id DESC LIMIT $8`

export async function serviceGroupAssignmentOptions(
  tx: TenantTx,
  detail: ServiceRequestDetail,
  cursor: string | null,
  limit: number,
  groupId: string | null = null,
): Promise<ServiceGroupAssignmentOption[]> {
  requireAwaitingAssignment(detail)
  const { request, current, enrollment, today } = detail
  const paid = (
    await tx.query<{ paid: number }>(
      `SELECT coalesce(sum(amount_minor),0)::bigint AS paid FROM payment_allocations WHERE invoice_id=$1`,
      [enrollment!.requiredInvoiceId],
    )
  ).rows[0]!.paid
  const paymentEligible =
    enrollment!.seatCondition === 'before_payment' || paid >= enrollment!.requiredMinor
  const rows = (
    await tx.query<Candidate>(CANDIDATES, [
      request.serviceId,
      request.branchId,
      request.learnerId,
      groupId,
      enrollment!.startsOn,
      enrollment!.endsOn,
      cursor,
      limit,
    ])
  ).rows
  return rows.map((row) => {
    const d = row.definition,
      blockers: ServiceGroupAssignmentBlocker[] = [],
      capacity = d?.capacity ?? null,
      ageEligible =
        !!d &&
        row.ageMonths !== null &&
        d.minAgeMonths !== null &&
        row.ageMonths >= d.minAgeMonths &&
        (d.ageMaxMode === 'unbounded' ||
          (d.maxAgeMonths !== null && row.ageMonths <= d.maxAgeMonths)),
      periodEligible =
        !!d?.startsOn &&
        enrollment!.startsOn >= d.startsOn &&
        (!d.endsOn || (!!enrollment!.endsOn && enrollment!.endsOn <= d.endsOn))
    if (!row.active) blockers.push('inactive_context')
    if (d && d.levelName !== current.levelName) blockers.push('level_mismatch')
    if (row.deliveryMode !== current.offerSnapshot!.deliveryMode) blockers.push('delivery_mismatch')
    if (!ageEligible) blockers.push('age_ineligible')
    if (!periodEligible) blockers.push('period_ineligible')
    if (enrollment!.endsOn && enrollment!.endsOn < today) blockers.push('period_ended')
    if (!row.capacityVersionId || capacity === null) blockers.push('capacity_unavailable')
    else if (row.occupied !== null && row.occupied >= capacity) blockers.push('group_full')
    if (!paymentEligible) blockers.push('payment_required')
    return {
      groupId: row.groupId,
      groupName: row.groupName,
      deliveryMode: row.deliveryMode,
      levelName: d?.levelName ?? null,
      capacityVersionId: row.capacityVersionId,
      capacity,
      occupied: row.occupied,
      available:
        capacity !== null && row.occupied !== null ? Math.max(0, capacity - row.occupied) : null,
      ageEligible,
      periodEligible,
      eligible: blockers.length === 0,
      blockers,
    }
  })
}
