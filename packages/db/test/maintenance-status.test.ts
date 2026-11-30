import { afterAll, beforeAll, expect, it } from 'vitest'
import { maintenanceStatus } from '../src/maintenance-status'
import { buildWorld, type World } from './world'

let world: World
beforeAll(async () => {
  world = await buildWorld()
})
afterAll(async () => {
  await world.close()
})
it('returns scoped counts and has no destructive lifecycle operation', async () => {
  const first = await maintenanceStatus(world.db, world.org.a)
  expect(first.deletionEnabled).toBe(false)
  expect(Object.keys(first.defaultPartitionRows)).toHaveLength(4)
  expect(
    Object.values(first.lifecycle).every((value) => Number.isInteger(value) && value >= 0),
  ).toBe(true)
  expect(await maintenanceStatus(world.db, world.org.a)).toEqual(first)
})
