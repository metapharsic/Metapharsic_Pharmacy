import { NextResponse } from 'next/server'

import { EInvoiceSetupError } from '@/lib/einvoice/einvoice-admin'

/** Error → JSON response for the e-invoicing routes. */
export function einvoiceFail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status =
    message === 'Unauthorized'
      ? 401
      : message.startsWith('Forbidden')
        ? 403
        : err instanceof EInvoiceSetupError || /^(ZATCA|IRP|Invalid)/.test(message)
          ? 400
          : 500
  return NextResponse.json({ success: false, error: { code: 'EINVOICE', message } }, { status })
}
