/** Only a trusted loopback development/test origin may use plain HTTP in a production build. */
export function upgradeInsecureRequests(
  nodeEnv: string | undefined,
  publicBaseUrl: string | undefined,
) {
  if (nodeEnv !== 'production') return false
  try {
    const url = new URL(publicBaseUrl ?? '')
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      return false
  } catch {
    // Missing or malformed deployment configuration keeps the stronger policy.
  }
  return true
}
