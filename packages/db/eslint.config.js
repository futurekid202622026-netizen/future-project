import base from '@fk/config/eslint'

// packages/db is the only place allowed to import the raw PostgreSQL client.
export default [...base, { rules: { 'no-restricted-imports': 'off' } }]
