import { api } from './api'
import type { Branch } from './branch'

/** Branches are returned as one authorized list, without cursor/limit parameters. */
export async function readBranchOptions(signal: AbortSignal): Promise<Branch[]> {
  return (await api<{ items: Branch[] }>('/branches', { signal })).items
}
