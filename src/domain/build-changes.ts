/**
 * What an update brought: the merged changes between two builds, read from
 * GitHub's comparison of their commits, and which build a browser should be
 * told it was moved off.
 */

import { z } from 'zod'

export interface BuildChange {
  /** The change's title, without the "(#12)" GitHub puts after it. */
  title: string
  /** Its pull request number, or null for a commit made without one. */
  pullRequest: number | null
  sha: string
}

/** The part of GitHub's compare answer this reads. */
export const comparisonSchema = z.object({
  commits: z.array(z.object({ sha: z.string(), commit: z.object({ message: z.string() }) })),
})

/** One line a merged change, newest first (GitHub lists them oldest first). */
export function changesOf(comparison: z.infer<typeof comparisonSchema>): BuildChange[] {
  return comparison.commits
    .map(({ sha, commit }) => {
      const subject = (commit.message.split('\n', 1)[0] ?? '').trim()
      const number = /\s*\(#(\d+)\)$/.exec(subject)
      return {
        title: number ? subject.slice(0, number.index) : subject,
        pullRequest: number ? Number(number[1]) : null,
        sha,
      }
    })
    .reverse()
}

/**
 * The build this browser was on before the running one, or null when there is
 * nothing to say. A browser that has never noted a build (its first visit, or
 * the update that brought this card) goes by the update just recorded.
 */
export function buildReplaced(input: {
  running: string
  lastSeen: string | null
  updatedFrom: string | null
}): string | null {
  const before = input.lastSeen ?? input.updatedFrom
  return before && before !== input.running ? before : null
}
