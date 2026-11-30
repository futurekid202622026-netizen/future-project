/* eslint-disable no-console -- command-line tool */
import { ensurePartitions, migrate, migrationStatus, resetDatabase } from './migrate'

const command = process.argv[2]
const url = process.env.MIGRATION_DATABASE_URL

function requireUrl(): string {
  if (!url) {
    console.error('MIGRATION_DATABASE_URL is not set (the app_owner connection string).')
    process.exit(2)
  }
  return url
}

function requireLocalOrTest() {
  const env = process.env.APP_ENV
  if (env !== 'local' && env !== 'test') {
    console.error(
      `Refusing: this command is destructive and only runs with APP_ENV=local or test (got ${env ?? 'unset'}).`,
    )
    process.exit(2)
  }
}

try {
  switch (command) {
    case 'migrate': {
      const { appliedNow } = await migrate(requireUrl(), { log: (m) => console.log(m) })
      console.log(
        appliedNow.length
          ? `Applied ${appliedNow.length} migration(s).`
          : 'Database is up to date.',
      )
      break
    }
    case 'status': {
      const status = await migrationStatus(requireUrl())
      for (const row of status.applied)
        console.log(`applied  ${row.version}_${row.name}  ${row.appliedAt.toISOString()}`)
      for (const name of status.pending) console.log(`pending  ${name}`)
      process.exitCode = status.pending.length ? 1 : 0
      break
    }
    case 'partitions': {
      const created = await ensurePartitions(requireUrl(), Number(process.argv[3] ?? 24))
      console.log(`Created ${created} partition(s).`)
      break
    }
    case 'reset': {
      requireLocalOrTest()
      const confirmation = process.argv.find((arg) => arg.startsWith('--confirm-database='))
      await resetDatabase(requireUrl(), {
        purpose: 'local',
        env: process.env,
        confirmDatabase: confirmation?.slice('--confirm-database='.length) ?? '',
      })
      console.log('Database reset. Run `pnpm db:migrate` next.')
      break
    }
    default:
      console.error('Usage: cli <migrate | status | partitions [monthsAhead] | reset>')
      process.exit(2)
  }
} catch (err) {
  console.error((err as Error).message)
  process.exit(1)
}
