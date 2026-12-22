import { createFileRoute } from '@tanstack/react-router'
import siteMetadata from '../metadata.json'
import { AppGate } from '@/components/chat/shell'

export const Route = createFileRoute('/c/$conversationId')({
  head: () => ({
    meta: [
      { title: siteMetadata.default.title },
      { name: 'description', content: siteMetadata.default.description },
    ],
  }),
  component: ConversationPage,
})

function ConversationPage() {
  const { conversationId } = Route.useParams()
  return <AppGate activeId={conversationId} />
}
