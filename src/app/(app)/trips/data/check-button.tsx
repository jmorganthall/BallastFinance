'use client'

import { useFormStatus } from 'react-dom'

/** A press that waits on other people's servers: it says so, and cannot be pressed twice. */
export function CheckButton({ children, busy, className }: { children: string; busy: string; className: string }) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" disabled={pending} aria-live="polite" className={className}>
      {pending ? busy : children}
    </button>
  )
}
