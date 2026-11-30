import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPublicSiteLoader } from '../src/lib/public-site-source.ts'

const data = {
  settings: { phone: '+201062847200' },
  content: [
    {
      id: 'page-1',
      slug: 'family-guide',
      kind: 'page',
      published: true,
      ar: { title: 'دليل الأسرة' },
      en: { title: 'Family guide' },
    },
  ],
}
const response = () =>
  new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })

test('initial outage has no snapshot and does not masquerade as empty content', async () => {
  const load = createPublicSiteLoader('http://cms.invalid', async () => {
    throw new TypeError('offline')
  })
  assert.equal(await load(), null)
})
test('a healthy custom route survives transient CMS HTTP errors', async () => {
  let time = 0
  let offline = false
  const load = createPublicSiteLoader(
    'http://cms.invalid',
    async () => (offline ? new Response('', { status: 503 }) : response()),
    () => time,
  )
  assert.deepEqual(await load(), data)
  time = 31_000
  offline = true
  assert.deepEqual(await load(), data)
})
test('failed snapshots expire after one hour and can recover', async () => {
  let time = 0
  let offline = false
  const load = createPublicSiteLoader(
    'http://cms.invalid',
    async () => {
      if (offline) throw new TypeError('offline')
      return response()
    },
    () => time,
  )
  await load()
  offline = true
  time = 3_600_001
  assert.equal(await load(), null)
  offline = false
  time += 31_000
  assert.deepEqual(await load(), data)
})
test('malformed source content cannot replace the valid sitemap snapshot', async () => {
  let time = 0
  const load = createPublicSiteLoader(
    'http://cms.invalid',
    async () => (time ? new Response('{"content":[]}') : response()),
    () => time,
  )
  await load()
  time = 31_000
  assert.deepEqual(await load(), data)
})
test('fresh snapshots do not fetch on every page request', async () => {
  let calls = 0
  const load = createPublicSiteLoader(
    'http://cms.invalid',
    async () => {
      calls++
      return response()
    },
    () => 0,
  )
  await load()
  await load()
  assert.equal(calls, 1)
})
test('concurrent visitors share one fetch and result', async () => {
  let calls = 0
  let resolve
  const load = createPublicSiteLoader(
    'http://cms.invalid',
    () => {
      calls++
      return new Promise((done) => {
        resolve = done
      })
    },
    () => 0,
  )
  const first = load()
  const second = load()
  resolve(response())
  assert.deepEqual(await first, data)
  assert.deepEqual(await second, data)
  assert.equal(calls, 1)
})
test('synchronous fetch failure still permits a later retry', async () => {
  let time = 0
  const load = createPublicSiteLoader(
    'http://cms.invalid',
    () => {
      if (!time) throw new TypeError('offline')
      return Promise.resolve(response())
    },
    () => time,
  )
  assert.equal(await load(), null)
  time = 31_000
  assert.deepEqual(await load(), data)
})
