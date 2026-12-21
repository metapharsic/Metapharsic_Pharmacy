import { NextResponse } from 'next/server'

export function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status =
    message === 'Unauthorized'
      ? 401
      : message.startsWith('Forbidden')
        ? 403
        : /^(Unknown application|Invalid)/.test(message)
          ? 400
          : 500
  return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
}
