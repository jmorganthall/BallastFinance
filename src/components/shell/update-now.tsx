'use client'

/**
 * "Update now" in the footer's update notice (design 2026-10-29). Pressing it
 * asks the server to call Watchtower; the page then says what is happening
 * (downloading, restarting, opening the new version), waits for a different
 * build to answer and reloads. It gives up after four minutes, or sooner once
 * Watchtower has answered, and says so, because Watchtower taking the request
 * never meant the build changed.
 */

import { useEffect, useRef, useState } from 'react'
import { updateNowAction } from '@/server/actions'
import {
  GIVE_UP_AFTER_ANSWER_MS,
  GIVE_UP_AFTER_MS,
  POLL_EVERY_MS,
  askWhichBuild,
  isAnotherBuild,
  outcomeOfCallError,
  waitingWords,
} from './update-now-logic'

type Phase =
  | { kind: 'idle' }
  | { kind: 'waiting'; answering: boolean }
  | { kind: 'opening' }
  | { kind: 'stuck' }
  | { kind: 'error'; message: string }

export function UpdateNow({ revision }: { revision: string | null }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const giveUpAt = useRef(0)
  const waiting = phase.kind === 'waiting'

  useEffect(() => {
    if (!waiting) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      const polled = await askWhichBuild()
      if (stopped) return
      if (isAnotherBuild(revision, polled)) {
        setPhase({ kind: 'opening' })
        window.location.reload()
        return
      }
      if (Date.now() > giveUpAt.current) {
        setPhase({ kind: 'stuck' })
        return
      }
      setPhase({ kind: 'waiting', answering: polled !== null })
      timer = setTimeout(ask, POLL_EVERY_MS)
    }
    timer = setTimeout(ask, POLL_EVERY_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [waiting, revision])

  const press = async () => {
    giveUpAt.current = Date.now() + GIVE_UP_AFTER_MS
    setPhase({ kind: 'waiting', answering: true })
    // The wait may already have ended (a new build answered first): never go back from that.
    const stopWaiting = (next: Phase) => setPhase((now) => (now.kind === 'waiting' ? next : now))
    try {
      const result = await updateNowAction()
      // No answer at all: the session ended and the action sent the page to sign in.
      if (!result) stopWaiting({ kind: 'idle' })
      else if (!result.started) stopWaiting({ kind: 'error', message: result.message })
      else if (result.answered) giveUpAt.current = Date.now() + GIVE_UP_AFTER_ANSWER_MS
    } catch (error) {
      if (outcomeOfCallError(error) === 'failed') {
        stopWaiting({
          kind: 'error',
          message: 'Something went wrong before Watchtower was asked. Nothing was updated.',
        })
      }
    }
  }

  if (phase.kind === 'waiting' || phase.kind === 'opening') {
    return (
      <p className="mt-4 font-medium" role="status">
        {phase.kind === 'opening' ? 'The new version is up. Opening it…' : waitingWords(phase.answering)}
      </p>
    )
  }
  if (phase.kind === 'stuck') {
    return (
      <p className="mt-4" role="status">
        Watchtower took the request, but Ballast is still on {revision ? revision.slice(0, 7) : 'the same build'}.{' '}
        <a href="/settings#updates" className="underline">
          See the update history
        </a>
        .
      </p>
    )
  }
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={press}
        className="rounded-xl bg-[var(--color-accent)] px-4 py-2 font-medium text-[var(--color-on-fill)]"
      >
        Update now
      </button>
      {phase.kind === 'error' ? (
        <p className="mt-2 text-[var(--color-behind)]" role="alert">
          {phase.message}
        </p>
      ) : null}
    </div>
  )
}
