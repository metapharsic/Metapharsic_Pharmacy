import { PowerOff } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { serviceDefinition, type ServiceKey } from '@/lib/services/service-catalog'
import { getUserServices, isServiceOn } from '@/lib/services/user-services'

/** Layout of a page folder that belongs to a service: the page opens only while the service is on. */
export async function ServicePage({ service, children }: { service: ServiceKey; children: ReactNode }) {
  const services = await getUserServices()
  if (!services || isServiceOn(services, service)) return <>{children}</>
  const { label } = serviceDefinition(service)
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
      <PowerOff className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <h1 className="text-xl font-semibold">{label} is turned off</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Your shop does not have this service now. Your old data is safe. Ask Metapharsic to turn it on.
      </p>
      <Button asChild variant="outline" size="sm">
        <Link href="/">Back to dashboard</Link>
      </Button>
    </div>
  )
}
