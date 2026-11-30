/** Package-relative output: CI retains reports; thresholds follow a measured baseline. */
export const coverageOptions = {
  provider: 'v8',
  reporter: ['text-summary', 'json-summary', 'html'],
  reportsDirectory: 'coverage',
  include: ['src/**/*.ts'],
}
