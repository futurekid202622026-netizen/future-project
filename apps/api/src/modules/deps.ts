import type { Database } from '@fk/db'
import type { Router } from 'express'
import type { Logger } from 'pino'
import type { Services } from '../app'
import type { Config } from '../config'

export type ModuleDeps = {
  config: Config
  logger: Logger
  db: Database
  services: Services
}

export type ModuleFactory = (deps: ModuleDeps) => Router
