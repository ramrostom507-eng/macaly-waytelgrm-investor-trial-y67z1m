import { createFileRoute } from '@tanstack/react-router'
import { LegalPage } from '@/legal/LegalPage'

export const Route = createFileRoute('/privacy')({
  head: () => ({
    meta: [{ title: 'Privacy — WAYTELGRM' }],
  }),
  component: () => <LegalPage kind="privacy" />,
})
