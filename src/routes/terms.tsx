import { createFileRoute } from '@tanstack/react-router'
import { LegalPage } from '@/legal/LegalPage'

export const Route = createFileRoute('/terms')({
  head: () => ({
    meta: [{ title: 'Terms — WAYTELGRM' }],
  }),
  component: () => <LegalPage kind="terms" />,
})
