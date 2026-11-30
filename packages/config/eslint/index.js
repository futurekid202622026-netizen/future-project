// Shared flat ESLint config for all new platform packages.
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

/**
 * Only packages/db may talk to PostgreSQL directly. Everything else must go
 * through @fk/db (withTenant), so RLS context is always set (Section 2.4).
 */
export const restrictRawDatabaseClients = {
  'no-restricted-imports': [
    'error',
    {
      paths: [
        { name: 'pg', message: 'Use @fk/db (withTenant) instead of the raw pg client.' },
        { name: 'postgres', message: 'Use @fk/db (withTenant) instead of a raw client.' },
        { name: 'drizzle-orm/node-postgres', message: 'Use @fk/db (withTenant).' },
      ],
    },
  ],
}

const SQL_MESSAGE =
  'Never build SQL from strings. Pass values as parameters ($1, $2, …) or use the typed query builder.'

/**
 * No string-built SQL (finding class: injection). Flags `.query()`-style calls
 * whose text is a template literal with ${} parts or a "+" concatenation, and
 * Drizzle's `sql.raw()`. A constant template literal or a plain string is fine.
 */
export const forbidStringBuiltSql = {
  'no-restricted-syntax': [
    'error',
    {
      selector:
        'CallExpression[callee.property.name=/^(query|execute|unsafe)$/] > TemplateLiteral[expressions.length>0]',
      message: SQL_MESSAGE,
    },
    {
      selector:
        "CallExpression[callee.property.name=/^(query|execute|unsafe)$/] > BinaryExpression[operator='+']",
      message: SQL_MESSAGE,
    },
    {
      selector: "CallExpression[callee.object.name='sql'][callee.property.name='raw']",
      message: SQL_MESSAGE,
    },
  ],
}

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/.next-e2e/**',
      '**/.next-verify/**',
      '**/.next-verify-meetings/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/coverage/**',
      '**/.data/**',
      '**/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      ...restrictRawDatabaseClients,
      ...forbidStringBuiltSql,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'error',
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    files: ['**/*.test.ts', '**/test/**'],
    rules: { 'no-console': 'off' },
  },
)
