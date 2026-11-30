import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Layout } from '@/components/layout/Layout'
import { Home } from '@/pages/Home'
import { PlaceholderPage } from '@/pages/PlaceholderPage'

const NotFound = lazy(() =>
  import('@/pages/NotFound').then((m) => ({ default: m.NotFound })),
)

function PageFallback() {
  return (
    <div className="container-page flex min-h-[50vh] items-center justify-center py-28" aria-busy="true">
      <div className="h-10 w-10 animate-pulse rounded-full bg-pastel-yellow" />
    </div>
  )
}

export function AppRoutes() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="about" element={<PlaceholderPage pageKey="about" path="/about" />} />
          <Route path="programs" element={<PlaceholderPage pageKey="programs" path="/programs" />} />
          <Route
            path="programs/:slug"
            element={<PlaceholderPage pageKey="programDetails" path="/programs" />}
          />
          <Route
            path="activities"
            element={<PlaceholderPage pageKey="activities" path="/activities" />}
          />
          <Route path="teachers" element={<PlaceholderPage pageKey="teachers" path="/teachers" />} />
          <Route path="blog" element={<PlaceholderPage pageKey="blog" path="/blog" />} />
          <Route path="blog/:slug" element={<PlaceholderPage pageKey="article" path="/blog" />} />
          <Route path="contact" element={<PlaceholderPage pageKey="contact" path="/contact" />} />
          <Route path="privacy" element={<PlaceholderPage pageKey="privacy" path="/privacy" />} />
          <Route path="terms" element={<PlaceholderPage pageKey="terms" path="/terms" />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
