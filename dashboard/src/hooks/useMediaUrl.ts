import { useEffect, useState } from 'react'
import { fetchMediaObjectUrl, isPrivateMedia } from '@/lib/api'

/**
 * Uploaded files are private: the API only serves them with a bearer token, so
 * they cannot be used directly in <img src>. This hook fetches the file with
 * auth and returns a short-lived object URL ('' while loading or on error).
 * Public URLs (http, data:, blob:) are returned unchanged.
 */
export function useMediaUrl(path: string | null | undefined): string {
  const value = path ?? ''
  const [objectUrl, setObjectUrl] = useState('')

  useEffect(() => {
    if (!isPrivateMedia(value)) return
    let cancelled = false
    let created = ''
    fetchMediaObjectUrl(value)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url)
          return
        }
        created = url
        setObjectUrl(url)
      })
      .catch(() => {
        if (!cancelled) setObjectUrl('')
      })
    return () => {
      cancelled = true
      setObjectUrl('')
      if (created) URL.revokeObjectURL(created)
    }
  }, [value])

  return isPrivateMedia(value) ? objectUrl : value
}
