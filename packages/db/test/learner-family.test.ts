import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withTenant, type TenantContext } from '../src'
import { buildWorld, insert, type World } from './world'
let w: World, admin: TenantContext, service: string
beforeEach(async () => {
  w = await buildWorld()
  admin = await w.as('admin')
  service = await withTenant(w.db, admin, (tx) =>
    insert(tx, 'education_services', { organization_id: w.org.a, name: 'خدمة الأسرة' }),
  )
})
afterEach(async () => w.close())
async function version(revision = 1, entries = 0) {
  return withTenant(w.db, admin, (tx) =>
    tx.query(
      `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,entry_count,reason,created_by) VALUES($1,$2,$3,$4,'mother',true,app.organization_today(),$5,'تحقق',$6)`,
      [w.org.a, w.id.s1, w.id.g1, revision, entries, w.id.admin],
    ),
  )
}
describe('independent family database boundaries', () => {
  it('hides new snapshots from staff, parents and another organization', async () => {
    await version()
    for (const key of ['m1', 't1', 'acc1', 'p1', 'bAdmin'])
      await withTenant(w.db, await w.as(key), async (tx) => {
        expect((await tx.query('SELECT * FROM learner_family_versions')).rows).toHaveLength(0)
        expect((await tx.query('SELECT * FROM learner_family_service_entries')).rows).toHaveLength(
          0,
        )
      })
  })
  it('requires sequential immutable revisions and complete snapshots', async () => {
    await version()
    await expect(version(1)).rejects.toThrow()
    await expect(version(3)).rejects.toThrow()
    await expect(version(2, 1)).rejects.toThrow('family snapshot entries are incomplete')
    await expect(
      withTenant(w.db, admin, (tx) => tx.query('UPDATE learner_family_versions SET active=false')),
    ).rejects.toThrow()
    await expect(
      withTenant(w.db, admin, (tx) => tx.query('DELETE FROM learner_family_versions')),
    ).rejects.toThrow()
    expect(
      (
        await withTenant(w.db, admin, (tx) =>
          tx.query('SELECT revision::text FROM learner_family_versions'),
        )
      ).rows,
    ).toEqual([{ revision: '1' }])
  })
  it('binds learner and guardian to their organization', async () => {
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query(
          `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,entry_count,reason,created_by) VALUES($1,$2,$3,1,'father',true,app.organization_today(),0,'خطأ',$4)`,
          [w.org.a, w.id.bStudent, w.id.g1, w.id.admin],
        ),
      ),
    ).rejects.toThrow()
  })
  it('checks active service scopes and refuses reserved grants without changing nursery links', async () => {
    await withTenant(w.db, admin, async (tx) => {
      await tx.query(
        `INSERT INTO learner_family_versions(organization_id,learner_id,guardian_id,revision,relation,active,valid_from,entry_count,reason,created_by) VALUES($1,$2,$3,1,'mother',true,app.organization_today(),1,'تحقق',$4)`,
        [w.org.a, w.id.s1, w.id.g1, w.id.admin],
      )
      await tx.query(
        `INSERT INTO learner_family_service_entries(organization_id,learner_id,guardian_id,revision,entry_index,service_id,branch_id,education,attendance,meetings,created_by) VALUES($1,$2,$3,1,1,$4,$5,true,false,false,$6)`,
        [w.org.a, w.id.s1, w.id.g1, service, w.id.a1, w.id.admin],
      )
      expect(
        (
          await tx.query(
            'SELECT active FROM student_guardians WHERE student_id=$1 AND guardian_id=$2',
            [w.id.s1, w.id.g1],
          )
        ).rows[0]?.active,
      ).toBe(true)
    })
    await expect(
      withTenant(w.db, admin, (tx) =>
        tx.query(
          `INSERT INTO learner_family_service_entries(organization_id,learner_id,guardian_id,revision,entry_index,service_id,branch_id,education,attendance,meetings,finance,created_by) VALUES($1,$2,$3,1,2,$4,$5,false,false,false,true,$6)`,
          [w.org.a, w.id.s1, w.id.g1, service, w.id.a1, w.id.admin],
        ),
      ),
    ).rejects.toThrow()
  })
})
