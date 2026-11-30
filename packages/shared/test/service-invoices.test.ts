import { describe, expect, it } from 'vitest'
import { issueServiceInvoicesSchema } from '../src/service-invoices'
const body = {
  requestId: '00000000-0000-4000-8000-000000000001',
  expectedRevision: '2',
  dueOn: '2030-01-01',
  reason: 'إصدار اتفاق',
}
describe('service invoice issuance contract', () => {
  it('requires an explicit due date or explicit agreement schedule and current revision', () => {
    expect(issueServiceInvoicesSchema.safeParse(body).success).toBe(true)
    expect(issueServiceInvoicesSchema.safeParse({ ...body, dueOn: null }).success).toBe(true)
    for (const extra of [
      { dueOn: undefined },
      { dueOn: '2030-02-30' },
      { expectedRevision: '0' },
      { reason: ' ' },
    ])
      expect(issueServiceInvoicesSchema.safeParse({ ...body, ...extra }).success).toBe(false)
  })
  it('never accepts client monetary, identity, status or account facts', () => {
    for (const extra of [
      { amountMinor: 1 },
      { paid: true },
      { studentId: body.requestId },
      { accountId: body.requestId },
      { issuedOn: '2020-01-01' },
    ])
      expect(issueServiceInvoicesSchema.safeParse({ ...body, ...extra }).success).toBe(false)
  })
})
