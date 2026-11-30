import Link from 'next/link'
import { headers } from 'next/headers'

export default async function NotFound() {
  const english = (await headers()).get('x-site-locale') === 'en'
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-bold">{english ? 'Page not found' : 'الصفحة غير موجودة'}</h1>
      <Link href={english ? '/en' : '/'} className="text-link underline">
        {english ? 'Back to home' : 'العودة للرئيسية'}
      </Link>
    </main>
  )
}
