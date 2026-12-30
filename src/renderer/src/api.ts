import type { PostaApi, Result } from './types'

declare global {
  interface Window {
    posta: PostaApi
  }
}

export async function call<T>(request: Promise<Result<T>>): Promise<T> {
  const result = await request
  if (!result.ok) throw new Error(result.error)
  return result.value
}
