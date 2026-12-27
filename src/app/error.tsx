'use client'

/**
 * What shows when a page or a press of a button fails. The usual cause is an
 * update: a page opened before it sends the old build's buttons to the new
 * server, which does not know them. Nothing runs then, and this says so.
 */

import { unstable_isUnrecognizedActionError } from 'next/navigation'

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  const updated = unstable_isUnrecognizedActionError(error)
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 px-4" role="alert">
      <h1 className="text-xl font-semibold">{updated ? 'Ballast was updated' : 'Something went wrong'}</h1>
      <p>
        {updated
          ? 'This page was opened before the update, so what you just pressed was not saved. Reload the page and do it again.'
          : 'This page could not be shown. Reload it, and check whether the last thing you did was saved before doing it again.'}
      </p>
      {error.digest ? <p className="text-xs text-[var(--color-ink-soft)]">Error {error.digest}</p> : null}
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-xl bg-[var(--color-accent)] px-4 py-2 font-medium text-[var(--color-on-fill)]"
      >
        Reload
      </button>
    </main>
  )
}
