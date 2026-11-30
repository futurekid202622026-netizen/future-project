import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyResponsibilityChange,
  responsibilityStatus,
} from '../src/lib/supervision-responsibilities.mjs'

const current = {
  domain: 'nursery',
  branchId: 'branch-a',
  classId: 'class-a',
  serviceId: null,
  groupId: null,
  teacherId: null,
  validFrom: '2026-10-01',
  validUntil: null,
}
const hidden = { ...current, branchId: 'branch-b', classId: 'class-b' }
const upcoming = { ...current, classId: 'class-c', validFrom: '2026-11-01' }

test('responsibility dates include the first and last organization day', () => {
  assert.equal(responsibilityStatus(current, '2026-10-29'), 'current')
  assert.equal(
    responsibilityStatus({ ...current, validFrom: '2026-10-29' }, '2026-10-29'),
    'current',
  )
  assert.equal(
    responsibilityStatus({ ...current, validUntil: '2026-10-29' }, '2026-10-29'),
    'current',
  )
  assert.equal(
    responsibilityStatus({ ...current, validUntil: '2026-10-28' }, '2026-10-29'),
    'ended',
  )
  assert.equal(responsibilityStatus(upcoming, '2026-10-29'), 'upcoming')
})

test('adding after a conflict keeps responsibilities added remotely and those hidden by the branch filter', () => {
  const local = { ...current, classId: 'local-new' }
  const remote = { ...current, classId: 'remote-new' }
  const latest = [current, hidden, remote]
  assert.deepEqual(applyResponsibilityChange(latest, { type: 'add', entry: local }), [
    current,
    hidden,
    remote,
    local,
  ])
  assert.deepEqual(latest, [current, hidden, remote])
})

test('editing a period changes only the reviewed original while preserving unrelated remote edits', () => {
  const remoteHidden = { ...hidden, teacherId: 'teacher-b' }
  const local = { ...current, validUntil: '2026-11-30' }
  const latest = [remoteHidden, current, upcoming]
  const result = applyResponsibilityChange(latest, {
    type: 'edit',
    original: current,
    entry: local,
  })
  assert.deepEqual(result, [remoteHidden, local, upcoming])
  assert.equal(current.validUntil, null)
  assert.equal(latest[1], current)
  assert.notEqual(result[0], remoteHidden)
})

test('stopping one responsibility preserves other branches and future responsibilities', () => {
  const latest = [current, hidden, upcoming]
  assert.deepEqual(applyResponsibilityChange(latest, { type: 'remove', original: current }), [
    hidden,
    upcoming,
  ])
  assert.equal(latest.length, 3)
})

test('a changed or removed original cannot be overwritten or silently recreated on conflict recovery', () => {
  for (const latest of [[{ ...current, validUntil: '2026-11-01' }], []]) {
    assert.throws(
      () =>
        applyResponsibilityChange(latest, {
          type: 'edit',
          original: current,
          entry: { ...current, validUntil: '2026-11-30' },
        }),
      /تغيرت هذه المسؤولية/,
    )
    assert.throws(
      () => applyResponsibilityChange(latest, { type: 'remove', original: current }),
      /تغيرت هذه المسؤولية/,
    )
  }
  assert.throws(
    () =>
      applyResponsibilityChange([current, { ...current }], { type: 'remove', original: current }),
    /تغيرت هذه المسؤولية/,
  )
})

test('matching the original does not depend on property insertion order', () => {
  const reordered = Object.fromEntries(Object.entries(current).reverse())
  assert.deepEqual(
    applyResponsibilityChange([current, hidden], { type: 'remove', original: reordered }),
    [hidden],
  )
})

test('duplicate additions and edits are rejected instead of consuming another responsibility', () => {
  assert.throws(
    () => applyResponsibilityChange([current], { type: 'add', entry: { ...current } }),
    /موجودة بالفعل/,
  )
  assert.throws(
    () =>
      applyResponsibilityChange([current, hidden], {
        type: 'edit',
        original: current,
        entry: hidden,
      }),
    /موجودة بالفعل/,
  )
})

test('an intervening save reaching the limit cannot cause an old add to overwrite the list', () => {
  const latest = Array.from({ length: 100 }, (_, i) => ({ ...current, classId: `class-${i}` }))
  assert.throws(
    () =>
      applyResponsibilityChange(latest, { type: 'add', entry: { ...current, classId: 'extra' } }),
    /الحد الأقصى/,
  )
  assert.equal(latest.length, 100)
})
