import type { AnchorHTMLAttributes, MouseEvent } from 'react'
import { fetchMediaObjectUrl, isPrivateMedia } from '@/lib/api'

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { path: string }

/**
 * Link to an uploaded (private) file. Opens it in a new tab after fetching it
 * with the user's token; public URLs behave like a normal link.
 */
export function SecureMediaLink({ path, onClick, children, ...rest }: Props) {
  if (!isPrivateMedia(path)) {
    return (
      <a href={path} target="_blank" rel="noreferrer" onClick={onClick} {...rest}>
        {children}
      </a>
    )
  }

  async function open(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault()
    onClick?.(event)
    // Open synchronously so popup blockers allow it, then point it at the file.
    const tab = window.open('', '_blank')
    try {
      const url = await fetchMediaObjectUrl(path)
      if (tab) tab.location.href = url
      else window.location.href = url
      setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000)
    } catch {
      tab?.close()
      window.alert('تعذر فتح الملف')
    }
  }

  return (
    <a href="#" onClick={(event) => void open(event)} {...rest}>
      {children}
    </a>
  )
}
