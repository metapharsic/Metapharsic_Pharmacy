import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { AccessWatcher } from '@/components/layout/access-watcher'
import { Header } from '@/components/layout/header'
import { Sidebar } from '@/components/layout/sidebar'
import { SubscriptionBanner } from '@/components/layout/subscription-banner'
import { SupportModeBanner } from '@/components/platform/support-mode-banner'
import { PosFloatingRestore } from '@/components/pos/pos-floating-restore'
import { ServicesProvider } from '@/components/services/services-provider'
import { ShortcutServices } from '@/components/shared/keyboard-shortcuts-provider'
import { subscriptionNotice } from '@/lib/auth/account-access'
import { accessRedirect, getAccessState } from '@/lib/auth/auth-helpers'
import { ROUTES } from '@/lib/constants/routes'
import { getUserServices, listEnabled } from '@/lib/services/user-services'

export const metadata: Metadata = {
  title: 'Dashboard',
}

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const access = await getAccessState()
  const destination = accessRedirect(access)
  if (destination || !access.session) {
    redirect(destination ?? ROUTES.LOGIN)
  }
  const { session } = access

  const canRenew = session.user.roles?.some((r) => r === 'owner' || r === 'manager')
  const notice =
    canRenew && !session.user.isSuperAdmin && !session.user.supportContext
      ? subscriptionNotice(session.user.organization?.subscriptionExpiresAt)
      : null

  const supportContext = session.user.supportContext ?? null

  const services = listEnabled(await getUserServices())

  return (
    <ServicesProvider enabled={services}>
      <ShortcutServices />
      <div className="flex h-screen overflow-hidden bg-background relative">
        <div className="app-watermark-overlay" aria-hidden="true" />
        <Sidebar supportContext={supportContext} />
        <div className="flex flex-1 flex-col overflow-hidden relative z-10">
          <Header supportContext={supportContext} />
          <SupportModeBanner supportContext={supportContext} />
          <AccessWatcher services={services} />
          {notice && <SubscriptionBanner notice={notice} />}
          <main className="flex-1 overflow-y-auto p-6 relative">
            {children}
          </main>
          <PosFloatingRestore />
        </div>
      </div>
    </ServicesProvider>
  )
}
