import { defineConfig } from 'tsup'

// Same bundling rule as the API: @fk/* bundled, npm libraries external and
// listed in this app's dependencies.
export default defineConfig({
  entry: ['src/main.ts', 'src/instrument.ts'],
  format: 'esm',
  target: 'node24',
  platform: 'node',
  sourcemap: true,
  clean: true,
  skipNodeModulesBundle: true,
  noExternal: [/^@fk\//],
})
