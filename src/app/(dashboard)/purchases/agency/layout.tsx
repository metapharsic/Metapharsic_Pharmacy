import type { ReactNode } from 'react'

import { ServicePage } from '@/components/services/service-page'


export default function Layout({ children }: { children: ReactNode }) {
  return <ServicePage service="agency_bills">{children}</ServicePage>
}
