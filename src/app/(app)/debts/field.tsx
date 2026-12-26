'use client'

import { useId, type ReactNode } from 'react'

export const fieldClass =
  'mt-1 w-full rounded-lg border bg-[var(--color-surface)] px-3 py-2 text-base text-[var(--color-ink)]'
export const okBorder = 'border-[var(--color-line)]'
export const badBorder = 'border-[var(--color-behind)]'

/**
 * A labelled box with its own complaint underneath. The render-prop hands the
 * control its class and the aria wiring, so every box reports a problem the
 * same way to a screen reader as it does to the eye.
 */
export function Field({
  label,
  hint,
  problem,
  children,
}: {
  label: string
  hint?: string
  problem?: string
  children: (attrs: {
    className: string
    'aria-invalid': boolean | undefined
    'aria-describedby': string | undefined
  }) => ReactNode
}) {
  const id = useId()
  const describedBy = problem ? `${id}-problem` : hint ? `${id}-hint` : undefined
  return (
    <label className="block text-sm font-medium">
      {label}
      {children({
        className: `${fieldClass} ${problem ? badBorder : okBorder}`,
        'aria-invalid': problem ? true : undefined,
        'aria-describedby': describedBy,
      })}
      {problem ? (
        <span id={`${id}-problem`} className="mt-1 block text-xs font-normal text-[var(--color-behind)]">
          {problem}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="mt-1 block text-xs font-normal text-[var(--color-ink-soft)]">
          {hint}
        </span>
      ) : null}
    </label>
  )
}
