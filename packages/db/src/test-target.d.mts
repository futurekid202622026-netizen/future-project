export type TestEnvironment = Record<string, string | undefined>
export type ResetOptions =
  | { purpose: 'test' | 'e2e'; env: TestEnvironment }
  | { purpose: 'local'; env: TestEnvironment; confirmDatabase: string }
export function requireTestTargets(
  env: TestEnvironment,
  purpose?: 'test' | 'e2e',
): {
  database: string
  migration: string
  readonly?: string
}
export function requireResetTarget(value: string, options: ResetOptions): string
