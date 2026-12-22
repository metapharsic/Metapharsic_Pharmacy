import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { ChangePasswordForm } from '@/components/auth/change-password-form'
import { accessRedirect, getAccessState } from '@/lib/auth/auth-helpers'
import { ROUTES } from '@/lib/constants/routes'

export const metadata: Metadata = {
  title: 'Change Password | PharmaCare Dispensary OS',
}

export const dynamic = 'force-dynamic'

export default async function ChangePasswordPage() {
  const access = await getAccessState()
  const destination = accessRedirect(access) ?? '/'
  if (destination !== ROUTES.CHANGE_PASSWORD) redirect(destination)

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <ChangePasswordForm email={access.session?.user.email ?? ''} />
    </main>
  )
}
