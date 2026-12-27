/** The read of past crowds and Thrill Data: going on now, or what the last one did, and the button that starts one. */
import { readCrowdsNowAction } from '@/server/actions'
import { crowdRunWords, type CrowdRun } from '@/domain'
import { smallButton } from '../shared'
import { RefreshWhile } from './refresh-while'

export function CrowdRunStatus({ run, at }: { run: CrowdRun | null; at: (when: Date) => string }) {
  return (
    <div className="mt-4 text-sm" role="status">
      {run === null ? null : (
        <>
          <p className="font-medium">{run.finishedAt === null ? `Reading now, since ${at(run.startedAt)}` : `Last read ${at(run.finishedAt)}`}</p>
          {crowdRunWords(run).map((line) => (
            <p key={line} className="mt-1">
              {line}
            </p>
          ))}
        </>
      )}
      {run !== null && run.finishedAt === null ? (
        <>
          <RefreshWhile />
          <p className="mt-1 text-xs text-[var(--color-ink-soft)]">A page a second, so the first read takes about two minutes. It carries on if you leave this page.</p>
        </>
      ) : (
        <form action={readCrowdsNowAction} className="mt-2">
          <button type="submit" className={smallButton}>
            Read past crowds and ask Thrill Data now
          </button>
        </form>
      )}
    </div>
  )
}
