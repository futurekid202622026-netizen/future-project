import type { Request } from 'express'
import type { UserRole } from './user.constants.js'
import type { Permission } from './permissions.js'

export type AuthUser = {
  id: string
  name: string
  email: string
  phone: string
  role: UserRole
  branchId: string | null
  status: 'active' | 'inactive'
  permissions: Permission[]
  permissionOverrides: Record<string, boolean>
  mustChangePassword: boolean
}

export type AuthedRequest = Request & {
  user?: AuthUser
}

export class HttpError extends Error {
  status: number
  code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
    this.name = 'HttpError'
  }
}
