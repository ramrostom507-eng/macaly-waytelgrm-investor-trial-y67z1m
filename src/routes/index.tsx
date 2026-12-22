import { createFileRoute } from '@tanstack/react-router'
import { canonicalUrl } from '../lib/canonical-url'
import siteMetadata from '../metadata.json'
import { AppGate } from '@/components/chat/shell'

const homepageMeta = siteMetadata['/']

export const Route = createFileRoute('/')({
  head: () => {
    const canonical = canonicalUrl('/')

    return {
      meta: [
        { title: homepageMeta.title },
        { name: 'description', content: homepageMeta.description },
      ],
      links: canonical ? [{ rel: 'canonical', href: canonical }] : [],
    }
  },
  component: () => <AppGate />,
})
