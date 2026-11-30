import type { ImgHTMLAttributes } from 'react'
import { useMediaUrl } from '@/hooks/useMediaUrl'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { path: string }

/** <img> for uploaded (private) files; fetched with the user's token. */
export function SecureImg({ path, alt = '', ...rest }: Props) {
  const src = useMediaUrl(path)
  return <img src={src || undefined} alt={alt} {...rest} />
}
