'use client'

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { KeyboardShortcutsDialog } from './keyboard-shortcuts-dialog'
import { useDatabaseBackup } from './database-backup-provider'
import { useServices } from '@/components/services/services-provider'
import { servicesForPage, type ServiceKey } from '@/lib/services/service-catalog'

type IsServiceOn = (key: ServiceKey) => boolean
const allOn: IsServiceOn = () => true

interface KeyboardShortcutsContextType {
  openShortcuts: () => void
  closeShortcuts: () => void
  isOpen: boolean
  setIsServiceOn: (isOn: IsServiceOn) => void
}

const KeyboardShortcutsContext = createContext<KeyboardShortcutsContextType>({
  openShortcuts: () => {},
  closeShortcuts: () => {},
  isOpen: false,
  setIsServiceOn: () => {},
})

export function useShortcuts() {
  return useContext(KeyboardShortcutsContext)
}

/** Sits inside the dashboard and tells the app-wide shortcuts which services are on. */
export function ShortcutServices() {
  const isOn = useServices()
  const { setIsServiceOn } = useShortcuts()
  useEffect(() => {
    setIsServiceOn(isOn)
    return () => setIsServiceOn(allOn)
  }, [isOn, setIsServiceOn])
  return null
}

export function KeyboardShortcutsProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const [isServiceOn, setServiceCheck] = useState<IsServiceOn>(() => allOn)
  const serviceCheck = useRef(isServiceOn)
  serviceCheck.current = isServiceOn
  const router = useRouter()
  const pathname = usePathname()
  const { openBackup } = useDatabaseBackup()

  const openShortcuts = useCallback(() => setIsOpen(true), [])
  const closeShortcuts = useCallback(() => setIsOpen(false), [])
  const setIsServiceOn = useCallback((isOn: IsServiceOn) => setServiceCheck(() => isOn), [])

  useEffect(() => {
    // A key for a service that is off does nothing, so a half-made bill is not lost.
    const go = (href: string) => {
      if (servicesForPage(href).every((key) => serviceCheck.current(key))) router.push(href)
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeElement = document.activeElement
      const isInput =
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        (activeElement as HTMLElement)?.isContentEditable

      // Global Shortcut: Ctrl+Shift+B for Database Backup
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        if (serviceCheck.current('excel_backup')) openBackup()
        return
      }

      // Global Function Keys (F1..F8): Always execute, even inside input focus!
      if (e.key === 'F1') {
        e.preventDefault()
        setIsOpen((prev) => !prev)
        return
      }

      if (e.key === 'F2') {
        e.preventDefault()
        go('/pos')
        return
      }

      if (e.key === 'F3') {
        e.preventDefault()
        go('/products')
        return
      }

      if (e.key === 'F4') {
        e.preventDefault()
        go('/expiry')
        return
      }

      if (e.key === 'F6') {
        e.preventDefault()
        go('/purchases/scan')
        return
      }

      if (e.key === 'F7') {
        e.preventDefault()
        go('/inventory')
        return
      }

      if (e.key === 'F8') {
        e.preventDefault()
        go('/customers')
        return
      }

      // Alt key combinations (only if not editing multi-line text)
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        const key = e.key.toLowerCase()

        if (key === 'p') {
          e.preventDefault()
          go('/purchases/new')
          return
        }

        if (key === 's') {
          e.preventDefault()
          go('/sales')
          return
        }

        if (key === 'r') {
          e.preventDefault()
          go('/returns/sales')
          return
        }

        if (key === 'h') {
          e.preventDefault()
          go('/')
          return
        }
      }

      // '?' with Shift (or Ctrl+/) when outside text inputs
      if (!isInput && (e.key === '?' || (e.ctrlKey && e.key === '/'))) {
        e.preventDefault()
        setIsOpen(true)
        return
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [router, openBackup])

  return (
    <KeyboardShortcutsContext.Provider value={{ openShortcuts, closeShortcuts, isOpen, setIsServiceOn }}>
      {children}
      <KeyboardShortcutsDialog open={isOpen} onOpenChange={setIsOpen} isServiceOn={isServiceOn} />
    </KeyboardShortcutsContext.Provider>
  )
}
