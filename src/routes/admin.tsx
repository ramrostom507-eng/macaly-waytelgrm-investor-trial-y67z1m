import { createFileRoute } from '@tanstack/react-router'
import { Suspense, lazy } from 'react'

// Separate chunk: regular chat users never download the admin bundle.
const AdminApp = lazy(() => import('@/admin/AdminApp'))

export const Route = createFileRoute('/admin')({
  ssr: false,
  head: () => ({
    meta: [
      { title: 'لوحة الإدارة' },
      { name: 'robots', content: 'noindex,nofollow' },
    ],
  }),
  component: () => (
    <Suspense fallback={null}>
      <AdminApp />
    </Suspense>
  ),
})
