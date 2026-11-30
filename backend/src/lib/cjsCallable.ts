export function unwrapModule<T>(mod: unknown): T {
  let current: unknown = mod
  for (let i = 0; i < 4; i++) {
    if (typeof current === 'function') return current as T
    if (current && typeof current === 'object' && 'default' in current) {
      current = (current as { default: unknown }).default
      continue
    }
    break
  }
  return current as T
}

export function cjsCallable<T>(mod: unknown): T {
  return unwrapModule<T>(mod)
}

export type MiddlewareFactory<TOptions = object> = (
  options?: TOptions,
) => import('express').RequestHandler
