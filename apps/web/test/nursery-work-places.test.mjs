import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyWorkPlaceChange,
  sameWorkPlaceRole,
  workPlaceStatus,
} from '../src/lib/nursery-work-places.mjs'

const place = { branchId: 'a', classId: 'class-a', validFrom: '2026-10-01', validUntil: null }
const hidden = { ...place, branchId: 'b', classId: 'class-b' }

test('work place dates include the start and final organization day', () => {
  assert.equal(workPlaceStatus(place, '2026-10-29'), 'current')
  assert.equal(
    workPlaceStatus({ ...place, validFrom: '2026-10-29', validUntil: '2026-10-29' }, '2026-10-29'),
    'current',
  )
  assert.equal(workPlaceStatus({ ...place, validFrom: '2026-10-30' }, '2026-10-29'), 'upcoming')
  assert.equal(workPlaceStatus({ ...place, validUntil: '2026-10-28' }, '2026-10-29'), 'ended')
})

test('rebasing an add keeps other branches and an intervening addition', () => {
  const remote = { ...place, classId: 'remote' },
    local = { ...place, classId: 'local' }
  const latest = [place, hidden, remote]
  assert.deepEqual(applyWorkPlaceChange(latest, { type: 'add', entry: local }), [
    place,
    hidden,
    remote,
    local,
  ])
  assert.equal(latest.length, 3)
})

test('editing one period retains remote edits to other work places', () => {
  const remotelyChanged = { ...hidden, validUntil: '2026-12-31' }
  const edited = { ...place, validUntil: '2026-11-30' }
  assert.deepEqual(
    applyWorkPlaceChange([place, remotelyChanged], {
      type: 'edit',
      original: place,
      entry: edited,
    }),
    [edited, remotelyChanged],
  )
  assert.equal(place.validUntil, null)
})

test('a branch-only teacher workplace stays separate from classroom access', () => {
  const branchOnly = { ...place, classId: null }
  const result = applyWorkPlaceChange([place], { type: 'add', entry: branchOnly })
  assert.deepEqual(result, [place, branchOnly])
  assert.equal(result[1].classId, null)
})

test('removing the last place produces an explicit empty schedule without a fallback place', () => {
  assert.deepEqual(applyWorkPlaceChange([place], { type: 'remove', original: place }), [])
  assert.deepEqual(applyWorkPlaceChange([place, hidden], { type: 'remove', original: place }), [
    hidden,
  ])
})

test('a changed, removed or ambiguous original is never overwritten or recreated', () => {
  for (const latest of [[], [{ ...place, validUntil: '2026-11-01' }], [place, { ...place }]]) {
    assert.throws(
      () => applyWorkPlaceChange(latest, { type: 'edit', original: place, entry: hidden }),
      /تغير مكان العمل/,
    )
    assert.throws(
      () => applyWorkPlaceChange(latest, { type: 'remove', original: place }),
      /تغير مكان العمل/,
    )
  }
})

test('duplicate places or an intervening full schedule block an old add', () => {
  assert.throws(
    () => applyWorkPlaceChange([place], { type: 'add', entry: { ...place } }),
    /موجود بالفعل/,
  )
  assert.throws(
    () => applyWorkPlaceChange([place, hidden], { type: 'edit', original: place, entry: hidden }),
    /موجود بالفعل/,
  )
  const latest = Array.from({ length: 100 }, (_, i) => ({ ...place, classId: `c-${i}` }))
  assert.throws(() => applyWorkPlaceChange(latest, { type: 'add', entry: place }), /الحد الأقصى/)
})

test('employee or role changes invalidate the captured work-place context', () => {
  const role = {
    userId: 'staff-a',
    role: 'custom_staff',
    customRoleId: 'role-a',
    scopeMode: 'classes',
  }
  assert.equal(sameWorkPlaceRole(role, { ...role }), true)
  for (const change of [
    { userId: 'staff-b' },
    { role: 'teacher' },
    { customRoleId: 'role-b' },
    { scopeMode: 'branches' },
  ])
    assert.equal(sameWorkPlaceRole(role, { ...role, ...change }), false)
})
