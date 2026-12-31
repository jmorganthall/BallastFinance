'use client'

/**
 * "Ballast is now on build abc1234", the first time this browser meets a new
 * build, with what changed in it a press away (after PathBrain's). It stays
 * until closed: right after an update is when a person looks away.
 */

import { useEffect, useState } from 'react'
import { buildChangesAction } from '@/server/actions'
import { buildReplaced, type BuildChange } from '@/domain/build-changes'

const SEEN_KEY = 'ballast.build.seen'
const REPO = 'https://github.com/jmorganthall/BallastFinance'

/** Notes the running build in this browser and returns the one it replaced, if any. */
function noteBuild(running: string, updatedFrom: string | null): string | null {
  try {
    const lastSeen = localStorage.getItem(SEEN_KEY)
    localStorage.setItem(SEEN_KEY, running)
    return buildReplaced({ running, lastSeen, updatedFrom })
  } catch {
    return null // A private window that keeps nothing would say it on every page.
  }
}

export function NowRunning({ revision, updatedFrom }: { revision: string; updatedFrom: string | null }) {
  const [before, setBefore] = useState<string | null>(null)
  const [changes, setChanges] = useState<BuildChange[] | 'closed' | 'loading' | 'unknown'>('closed')

  useEffect(() => {
    const replaced = noteBuild(revision, updatedFrom)
    if (replaced) setBefore(replaced)
  }, [revision, updatedFrom])

  if (!before) return null

  const showChanges = async () => {
    setChanges('loading')
    const found = await buildChangesAction(before).catch(() => null)
    setChanges(found && found.length > 0 ? found : 'unknown')
  }

  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md rounded-2xl border border-[var(--color-line)] bg-[var(--color-card)] p-4 text-sm text-[var(--color-ink)] shadow-lg md:bottom-4"
    >
      <p className="font-semibold">Ballast is now on build {revision.slice(0, 7)}.</p>
      {changes === 'loading' ? <p className="mt-2 text-[var(--color-ink-soft)]">Reading what changed…</p> : null}
      {changes === 'unknown' ? (
        <p className="mt-2">
          The list could not be read here.{' '}
          <a href={`${REPO}/compare/${before}...${revision}`} target="_blank" rel="noreferrer" className="underline">
            See it on GitHub
          </a>
        </p>
      ) : null}
      {Array.isArray(changes) ? (
        <ul className="mt-2 max-h-[40vh] list-disc space-y-1 overflow-y-auto pl-5">
          {changes.map((change) => (
            <li key={change.sha}>
              {change.title}{' '}
              <a
                href={change.pullRequest ? `${REPO}/pull/${change.pullRequest}` : `${REPO}/commit/${change.sha}`}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--color-ink-soft)] underline"
              >
                {change.pullRequest ? `#${change.pullRequest}` : change.sha.slice(0, 7)}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        {changes === 'closed' ? (
          <button
            type="button"
            onClick={showChanges}
            className="rounded-xl border border-[var(--color-line)] px-3 py-1.5 font-medium"
          >
            What changed
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setBefore(null)}
          className="rounded-xl bg-[var(--color-accent)] px-3 py-1.5 font-medium text-[var(--color-on-fill)]"
        >
          Close
        </button>
      </div>
    </div>
  )
}
