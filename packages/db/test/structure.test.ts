/**
 * Guard rails over the whole schema. These fail when someone adds a table or a
 * grant that skips the security model, so the model cannot erode by accident.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { env } from './world'

let client: pg.Client
beforeAll(async () => {
  client = new pg.Client({ connectionString: env('TEST_MIGRATION_DATABASE_URL') })
  await client.connect()
})
afterAll(async () => {
  await client.end()
})

const q = async <R extends Record<string, unknown>>(sql: string, values: unknown[] = []) =>
  (await client.query<R>(sql, values)).rows

const APPEND_ONLY = [
  'student_pickup_handover_versions',
  'service_subscription_changes',
  'evaluation_reports',
  'timetable_plan_history',
  'timetable_plan_weeks',
  'timetable_session_history',
  'service_group_assignments',
  'service_monthly_agreements',
  'service_monthly_invoice_periods',
  'service_enrollments',
  'service_invoice_issues',
  'finance_ledger_accounts',
  'invoice_ledger_accounts',
  'payment_ledger_accounts',
  'service_offers',
  'service_registration_requests',
  'service_registration_request_versions',
  'supervision_assignment_versions',
  'supervision_assignment_entries',
  'learner_family_versions',
  'learner_family_service_entries',
  'service_policies',
  'staff_service_assignment_versions',
  'staff_service_assignment_entries',
  'invoices',
  'payments',
  'payment_allocations',
  'expenses',
  'payroll_payouts',
  'audit_logs',
  'financial_operations',
  'staff_attendance_movements',
  'learner_identity_commands',
  'learner_nursery_admission_commands',
  'guardian_nursery_rights_versions',
  'staff_nursery_assignment_versions',
  'staff_nursery_assignment_entries',
  'staff_nursery_assignment_markers',
]
const PARTITIONED = ['student_attendance', 'staff_attendance', 'audit_logs', 'notifications']
const INTERNAL = ['schema_migrations']

describe('row-level security covers every table', () => {
  it('RLS is enabled AND forced on every table (partitions inherit from their parent)', async () => {
    const rows = await q<{
      relname: string
      relrowsecurity: boolean
      relforcerowsecurity: boolean
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        ORDER BY c.relname`,
    )
    const tables = rows.filter((r) => !INTERNAL.includes(r.relname))
    expect(tables.length).toBeGreaterThanOrEqual(35)
    for (const t of tables) {
      expect(t.relrowsecurity, `${t.relname} has RLS enabled`).toBe(true)
      expect(t.relforcerowsecurity, `${t.relname} has RLS forced (binds the owner too)`).toBe(true)
    }
  })

  it('every table has an organization boundary and at least one permissive policy', async () => {
    const rows = await q<{ tablename: string; policyname: string; permissive: string }>(
      `SELECT tablename, policyname, permissive FROM pg_policies WHERE schemaname = 'public'`,
    )
    const byTable = new Map<string, { policyname: string; permissive: string }[]>()
    for (const r of rows) byTable.set(r.tablename, [...(byTable.get(r.tablename) ?? []), r])
    const tables = (
      await q<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1`,
      )
    )
      .map((r) => r.relname)
      .filter((name) => !INTERNAL.includes(name))
    for (const table of tables) {
      const policies = byTable.get(table) ?? []
      expect(
        policies.some((p) => p.policyname === 'tenant_boundary' && p.permissive === 'RESTRICTIVE'),
        `${table}: tenant_boundary`,
      ).toBe(true)
      expect(
        policies.some((p) => p.permissive === 'PERMISSIVE'),
        `${table}: at least one grant`,
      ).toBe(true)
    }
  })

  it('every table with an organization_id column is covered by the boundary policy', async () => {
    const rows = await q<{ table_name: string }>(
      `SELECT DISTINCT c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE'`,
    )
    const policies = await q<{ tablename: string }>(
      `SELECT tablename FROM pg_policies WHERE policyname = 'tenant_boundary'`,
    )
    const covered = new Set(policies.map((p) => p.tablename))
    for (const r of rows) {
      if (/_\d{4}_\d{2}$|_default$/.test(r.table_name)) continue // partitions
      expect(covered.has(r.table_name), r.table_name).toBe(true)
    }
  })
})

describe('database roles', () => {
  it('no application role is a superuser or can bypass row-level security', async () => {
    const rows = await q<{
      rolname: string
      rolsuper: boolean
      rolbypassrls: boolean
      rolcreaterole: boolean
      rolcreatedb: boolean
    }>(
      `SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname IN ('app_owner', 'app_user', 'app_readonly')`,
    )
    expect(rows).toHaveLength(3)
    for (const r of rows) {
      expect(r.rolsuper, `${r.rolname} superuser`).toBe(false)
      expect(r.rolbypassrls, `${r.rolname} bypassrls`).toBe(false)
      expect(r.rolcreaterole, `${r.rolname} createrole`).toBe(false)
      expect(r.rolcreatedb, `${r.rolname} createdb`).toBe(false)
    }
  })

  it('app_user and app_readonly own nothing and have the 15 s / 30 s timeouts', async () => {
    const owned = await q(
      `SELECT c.relname FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname IN ('app_user', 'app_readonly')`,
    )
    expect(owned).toEqual([])
    const settings = await q<{ rolname: string; rolconfig: string[] }>(
      `SELECT r.rolname, s.setconfig AS rolconfig FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname IN ('app_user', 'app_readonly')`,
    )
    for (const name of ['app_user', 'app_readonly']) {
      const config = settings.filter((s) => s.rolname === name).flatMap((s) => s.rolconfig)
      expect(config, name).toEqual(
        expect.arrayContaining([
          'statement_timeout=15s',
          'idle_in_transaction_session_timeout=30s',
        ]),
      )
    }
  })

  it('append-only tables have no UPDATE/DELETE/TRUNCATE grant for the application, and a guard trigger', async () => {
    for (const table of APPEND_ONLY) {
      const grants = await q<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = $1 AND grantee IN ('app_user', 'app_readonly', 'PUBLIC')`,
        [table],
      )
      const privileges = grants.map((g) => g.privilege_type)
      for (const forbidden of ['UPDATE', 'DELETE', 'TRUNCATE']) {
        expect(privileges, `${table} grants ${forbidden}`).not.toContain(forbidden)
      }
      const triggers = (
        await q<{ tgname: string }>(
          `SELECT tgname FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal`,
          [table],
        )
      ).map((t) => t.tgname)
      expect(triggers, table).toEqual(
        expect.arrayContaining(['trg_append_only', 'trg_append_only_truncate']),
      )
    }
  })

  it('PUBLIC holds no table privileges and the migration bookkeeping is invisible to the application', async () => {
    const publicGrants = await q(
      `SELECT table_name FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee = 'PUBLIC'`,
    )
    expect(publicGrants).toEqual([])
    const bookkeeping = await q(
      `SELECT 1 FROM information_schema.role_table_grants WHERE table_name = 'schema_migrations' AND grantee IN ('app_user', 'app_readonly')`,
    )
    expect(bookkeeping).toEqual([])
  })

  it('the reporting role is read-only everywhere', async () => {
    const writes = await q<{ table_name: string; privilege_type: string }>(
      `SELECT table_name, privilege_type FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND grantee = 'app_readonly' AND privilege_type <> 'SELECT'`,
    )
    expect(writes).toEqual([])
  })

  it('SECURITY DEFINER is limited to maintenance, guarded bridges and the bounded learner registry', async () => {
    const rows = await q<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('app', 'public') AND p.prosecdef`,
    )
    expect(rows.map((r) => r.proname).sort()).toEqual([
      'attach_finance_ledger_account',
      'attendance_approval_actor',
      'attendance_approval_scope',
      'capture_attendance_notice',
      'capture_notification_event',
      'dispatch_notification_events',
      'ensure_month_partitions',
      'evaluation_report',
      'guard_finance_ledger_account',
      'guard_notification_configuration',
      'guard_shared_learner_identity',
      'guard_timetable_plan',
      'guard_timetable_session',
      'guard_verified_pickup_attendance',
      'learner_registry_branches',
      'learner_registry_create',
      'learner_registry_detail',
      'learner_registry_list',
      'learner_registry_update',
      'lock_learner_registry_association',
      'notification_inbox',
      'nursery_homework',
      'pickup_staff_actor',
      'pickup_staff_scope',
      'pickup_workflow',
      'publish_evaluation',
      'sync_guarded_learner_student',
      'sync_guarded_student_learner',
      'timetable_actor',
      'timetable_busy',
      'timetable_labels',
      'timetable_lock_teachers',
      'timetable_scope',
      'timetable_targets',
      'timetable_teacher_choices',
      'timetable_teacher_eligible',
    ])
  })
})

describe('conventions', () => {
  it('every mutable table keeps created/updated stamps maintained by triggers; append-only ones keep creation stamps', async () => {
    const exempt = new Set([...INTERNAL, 'evaluation_scores', 'sessions'])
    const tables = (
      await q<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1`,
      )
    ).map((r) => r.relname)
    for (const table of tables) {
      if (exempt.has(table)) continue
      const columns = (
        await q<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
          [table],
        )
      ).map((c) => c.column_name)
      if (table === 'staff_nursery_assignment_markers') {
        // This capability-free identity projection points to the stamped private
        // version; it must not duplicate audit metadata into staff-wide reads.
        expect(columns.sort()).toEqual(['organization_id', 'revision', 'user_id'])
        expect(
          await q(
            `SELECT 1 FROM pg_constraint WHERE conrelid=$1::regclass
          AND confrelid='staff_nursery_assignment_versions'::regclass AND contype='f'`,
            [table],
          ),
        ).toHaveLength(1)
        continue
      }
      // audit_logs stamps the event time in `at` (its partition key)
      expect(columns, `${table} created_at`).toContain(table === 'audit_logs' ? 'at' : 'created_at')
      expect(columns, `${table} created_by`).toContain('created_by')
      if (
        !APPEND_ONLY.includes(table) &&
        // insert-only link and token tables carry creation stamps only
        ![
          'user_branches',
          'attendance_staff_branches',
          'staff_attendance_open_sessions',
          'user_class_scopes',
          'class_teachers',
          'transport_route_students',
          'auth_tokens',
          'user_recovery_codes',
        ].includes(table)
      ) {
        expect(columns, `${table} updated_at`).toContain('updated_at')
        expect(columns, `${table} updated_by`).toContain('updated_by')
      }
    }
  })

  it('money columns are bigint minor units, never floating point or numeric', async () => {
    const rows = await q<{ table_name: string; column_name: string; data_type: string }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name LIKE '%\\_minor'`,
    )
    expect(rows.length).toBeGreaterThan(10)
    for (const r of rows) expect(r.data_type, `${r.table_name}.${r.column_name}`).toBe('bigint')
    const floats = await q(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('real', 'double precision', 'money')`,
    )
    expect(floats).toEqual([])
  })

  it('primary keys are uuids generated with UUID v7; partitioned tables are partitioned by month', async () => {
    const rows = await q<{ table_name: string; column_default: string | null }>(
      `SELECT table_name, column_default FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id' AND table_name <> ALL($1)`,
      [PARTITIONED.flatMap((t) => [t])],
    )
    for (const r of rows) {
      if (/_\d{4}_\d{2}$|_default$/.test(r.table_name)) continue
      // A nursery projection must reuse the existing learner/student UUID.
      if (r.table_name === 'nursery_enrollments') {
        expect(r.column_default, r.table_name).toBeNull()
        continue
      }
      expect(r.column_default, r.table_name).toContain('uuid_v7')
    }
    const partitioned = (
      await q<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_partitioned_table p ON p.partrelid = c.oid ORDER BY 1`,
      )
    ).map((r) => r.relname)
    expect(partitioned).toEqual([...PARTITIONED].sort())
  })

  it('every foreign key to an organization-scoped table is composite with organization_id', async () => {
    const rows = await q<{ conrelid: string; confrelid: string; cols: number; conname: string }>(
      `SELECT conrelid::regclass::text AS conrelid, confrelid::regclass::text AS confrelid, cardinality(conkey) AS cols, conname
         FROM pg_constraint
        WHERE contype = 'f' AND connamespace = 'public'::regnamespace`,
    )
    const loose = rows.filter((r) => r.cols === 1 && r.confrelid !== 'organizations')
    // single-column FKs are only allowed from partition-internal or to the organization itself
    expect(loose.map((r) => `${r.conrelid} → ${r.confrelid}`)).toEqual([])
  })
})
