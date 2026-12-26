'use client'

/**
 * How this share-out is split, with the percentages in boxes. Each amount
 * follows the typing at once (`checkSplit`, the plan's own arithmetic). Once
 * the boxes add up to 100% the address takes them, and the server works out
 * the rest again: which debts get what, and when the fun money is let go. Each
 * of those is said under the part it belongs to. "Remove this" leaves a part
 * out this time and gives its share to the others (`removeFromSplit`).
 *
 * Until those have caught up, "Use this split" waits, so what is confirmed is
 * always what is on the page. The boxes sit outside its form, so Enter in one
 * never confirms anything.
 */

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useId, useState, useTransition, type ReactNode } from 'react'
import {
  checkSplit,
  FUN_MONEY_FIELD,
  isUsualSplit,
  percentField,
  putBackInSplit,
  removeFromSplit,
  type AllocationDestination,
  type AllocationRule,
  type FunMoneyRelease,
} from '@/domain/allocation'
import { Card, Money } from '@/components/ui'

/** Long enough to type a second digit, short enough to feel like it follows. */
const SETTLE_MS = 350

const FUN_MONEY_CHOICES: { value: FunMoneyRelease; label: string }[] = [
  { value: 'once', label: 'All at once' },
  { value: 'halves', label: 'Half now, half in two weeks' },
]

type Typed = Partial<Record<AllocationDestination, string>>

export function SplitEditor({
  standing,
  rules,
  splitCents,
  funMoney,
  funMoneyNote,
  debt,
  action,
  children,
}: {
  /** The usual split, from Settings. */
  standing: AllocationRule[]
  /** The split the page was worked out with. */
  rules: AllocationRule[]
  splitCents: number
  /** How the page was worked out to let the fun money go. */
  funMoney: FunMoneyRelease
  /** The two halves and their days; empty when it goes all at once. */
  funMoneyNote: string
  /** Which debts get what. Null while debt gets nothing. */
  debt: ReactNode
  action: (formData: FormData) => Promise<void>
  /** The rest of what "Use this split" posts. */
  children: ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const problemId = useId()
  const releaseName = useId()
  const [pending, startTransition] = useTransition()
  const [typed, setTyped] = useState<Typed>(() => typedOf(rules))

  const [release, setRelease] = useState(funMoney)

  const split = checkSplit(standing, typed, splitCents)
  const caughtUp = split.rules !== null && isUsualSplit(rules, split.rules) && release === funMoney
  const usual = split.rules !== null && isUsualSplit(standing, split.rules)

  // The next address, when the split adds up and the page is not showing it.
  const next = new URLSearchParams(search)
  if (split.rules) {
    for (const rule of split.rules) {
      if (usual) next.delete(percentField(rule.destination))
      else next.set(percentField(rule.destination), String(rule.percent))
    }
  }
  if (release === 'once') next.set(FUN_MONEY_FIELD, release)
  else next.delete(FUN_MONEY_FIELD)
  const nextHref = caughtUp || !split.rules ? '' : `${pathname}?${next}`

  useEffect(() => {
    if (!nextHref) return
    const timer = setTimeout(() => startTransition(() => router.replace(nextHref, { scroll: false })), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [nextHref, router])

  const ready = caughtUp && !pending
  const stale = ready ? '' : 'opacity-50'

  return (
    <>
      {splitCents > 0 ? (
        <Card>
          <h2 className="font-semibold">How it is split</h2>
          <ul className="mt-2 divide-y divide-[var(--color-line)]">
            {split.rows.map((row) => {
              const removed = row.percent === 0
              const change = removed
                ? putBackInSplit(standing, split.rows, row.destination)
                : removeFromSplit(split.rows, row.destination)
              const changeLabel = removed ? 'Put it back' : 'Remove this'
              return (
                <li key={row.destination} className="py-2">
                  <div className="grid grid-cols-[1fr_auto_6rem] items-center gap-2 text-sm sm:gap-4">
                    <div className="flex flex-wrap items-center gap-x-4">
                      <span className={`font-medium ${removed ? 'text-[var(--color-ink-soft)]' : ''}`}>{row.label}</span>
                      {change ? (
                        <button
                          type="button"
                          aria-label={`${changeLabel}: ${row.label}`}
                          onClick={() => setTyped(change)}
                          className="min-h-11 text-xs text-[var(--color-accent)] underline underline-offset-4"
                        >
                          {changeLabel}
                        </button>
                      ) : null}
                    </div>
                    <label className="flex items-center gap-1">
                      <input
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={`${row.label}, percent`}
                        aria-invalid={row.percent === null}
                        aria-describedby={split.problem ? problemId : undefined}
                        value={row.typed}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const value = e.target.value
                          setTyped((current) => ({ ...current, [row.destination]: value }))
                        }}
                        className={`min-h-11 w-16 rounded-lg border bg-[var(--color-surface)] px-2 text-right text-base tabular text-[var(--color-ink)] ${
                          row.percent === null ? 'border-[var(--color-behind)]' : 'border-[var(--color-line)]'
                        }`}
                      />
                      <span className="text-[var(--color-ink-soft)]">%</span>
                    </label>
                    <span
                      className={`text-right text-base font-semibold tabular ${removed ? 'text-[var(--color-ink-soft)]' : ''}`}
                    >
                      <Money cents={row.amountCents} />
                    </span>
                  </div>

                  {row.destination === 'debt' && row.amountCents > 0 ? (
                    debt ? (
                      <div aria-busy={!ready} className={`pb-2 ${stale}`}>
                        {debt}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
                        {split.rules
                          ? 'Working out which debts get it…'
                          : 'Which debts get it shows here once the split adds up to 100%.'}
                      </p>
                    )
                  ) : null}

                  {row.destination === 'lifestyle' && row.amountCents > 0 ? (
                    <fieldset className="mt-1">
                      <legend className="sr-only">When to let the {row.label.toLowerCase()} go</legend>
                      <div className="flex flex-wrap gap-x-6">
                        {FUN_MONEY_CHOICES.map((choice) => (
                          <label key={choice.value} className="flex min-h-11 items-center gap-2 text-sm">
                            <input
                              type="radio"
                              name={releaseName}
                              value={choice.value}
                              checked={release === choice.value}
                              onChange={() => setRelease(choice.value)}
                            />
                            {choice.label}
                          </label>
                        ))}
                      </div>
                      {funMoneyNote ? (
                        <p className={`pb-1 text-xs text-[var(--color-ink-soft)] ${stale}`}>{funMoneyNote}</p>
                      ) : null}
                    </fieldset>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 border-t border-[var(--color-line)] pt-2 text-sm">
            <p id={problemId} role="status">
              <span className="font-semibold tabular">{split.totalPercent}%</span>
              {split.problem ? (
                <span className="ml-2 font-medium text-[var(--color-behind)]">{split.problem}</span>
              ) : null}
            </p>
            {usual ? null : (
              <button
                type="button"
                onClick={() => setTyped(typedOf(standing))}
                className="min-h-11 text-[var(--color-accent)] underline underline-offset-4"
              >
                Back to the usual split
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">
            Changes here are for this share-out only. The usual split is in{' '}
            <Link href="/settings" className="underline underline-offset-4">
              Settings
            </Link>
            .
          </p>
        </Card>
      ) : null}

      <form action={action} className="mt-6">
        {children}
        {rules.map((rule) => (
          <input key={rule.destination} type="hidden" name={percentField(rule.destination)} value={rule.percent} />
        ))}
        <input type="hidden" name={FUN_MONEY_FIELD} value={funMoney} />
        <button
          type="submit"
          disabled={!ready}
          className="w-full rounded-xl bg-[var(--color-accent)] px-4 py-3 font-medium text-[var(--color-on-fill)] disabled:opacity-60"
        >
          {split.rules ? 'Use this split' : 'The split has to add up to 100%'}
        </button>
      </form>
      <p className="mt-2 text-center text-xs text-[var(--color-ink-soft)]">
        Adds each move to your to-do list. Nothing happens until you say you have done it.
      </p>
    </>
  )
}

function typedOf(rules: readonly AllocationRule[]): Typed {
  const typed: Typed = {}
  for (const rule of rules) typed[rule.destination] = String(rule.percent)
  return typed
}
