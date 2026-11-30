import { defineConfig } from 'tsup'

// Bundle only our workspace packages (@fk/*, shipped as TypeScript source).
// Every npm library stays external and must be listed in this app's
// dependencies — including libraries used by bundled @fk packages (e.g. pg) —
// because it is resolved from node_modules at runtime.
export default defineConfig({
  entry: ['src/server.ts', 'src/instrument.ts', 'src/cli.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  sourcemap: true,
  clean: true,
  splitting: false,
  skipNodeModulesBundle: true,
  noExternal: [/^@fk\//],
})
