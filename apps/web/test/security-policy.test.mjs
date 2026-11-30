import assert from 'node:assert/strict'
import { test } from 'node:test'
import { upgradeInsecureRequests } from '../src/lib/security-policy.ts'

test('production keeps HTTPS upgrading for all non-loopback and unknown origins', () => {
  for (const url of [
    undefined,
    '',
    'invalid',
    'http://academy.example',
    'https://academy.example',
    'https://localhost',
    'http://localhost.attacker.example',
  ]) {
    assert.equal(upgradeInsecureRequests('production', url), true)
  }
})
test('explicit loopback HTTP builds can load resources in WebKit without relaxing script CSP', () => {
  for (const url of ['http://localhost:3300', 'http://127.0.0.1:3000', 'http://[::1]:3300']) {
    assert.equal(upgradeInsecureRequests('production', url), false)
  }
  assert.equal(upgradeInsecureRequests('development', 'http://localhost:3000'), false)
})
