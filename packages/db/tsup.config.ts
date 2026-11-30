import { defineConfig } from 'tsup'

// The migration CLI shipped in the `migrate` container image: only the runner,
// with npm libraries (pg) left external.
export default defineConfig({
  entry: ['src/cli.ts', 'src/site-cli.ts', 'src/encryption-cli.ts', 'src/maintenance-cli.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  sourcemap: true,
  clean: true,
  skipNodeModulesBundle: true,
  noExternal: [/^@fk\//],
})
