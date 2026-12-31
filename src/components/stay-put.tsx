'use client'

/**
 * Saving a tap without moving the page. A form inside `StayPut` saves through
 * `StayForm`: the server action answers with what went wrong, or null, instead
 * of a redirect, and the figures are drawn again around the person. What was
 * tapped stays at the same height on the screen, whatever grew or shrank above
 * it. Safari does not hold the place by itself, so it is done here for every
 * browser. The answer shows at the bottom of the screen, not the top of the page.
 */

import { Component, createContext, useContext, useState, type ReactNode } from 'react'
import { Problem } from './ui'

/** Saves the form and says what went wrong, or null. */
export type StayAction = (formData: FormData) => Promise<string | null>

const Tap = createContext<{ tapped(form: HTMLFormElement): void; answered(problem: string | null): void }>({ tapped() {}, answered() {} })

const SAVED_FOR_MS = 2000

export class StayPut extends Component<{ children: ReactNode }, { saved: boolean; problem: string | null }> {
  state = { saved: false, problem: null }
  /** The tapped form and everything it sits in, nearest first: the form itself may be gone once it is saved. */
  private spots: Element[] = []
  private hadFocus = false
  private timer: ReturnType<typeof setTimeout> | undefined

  private readonly tap = {
    tapped: (form: HTMLFormElement) => {
      this.spots = []
      for (let at: Element | null = form; at && at !== document.body; at = at.parentElement) this.spots.push(at)
      clearTimeout(this.timer)
      this.clear()
    },
    answered: (problem: string | null) => {
      clearTimeout(this.timer)
      this.setState({ saved: problem === null, problem })
      if (problem === null) this.timer = setTimeout(this.clear, SAVED_FOR_MS)
    },
  }

  private readonly clear = () => this.setState({ saved: false, problem: null })

  // Read just before the new figures are drawn, so scrolling while it saves is kept too.
  getSnapshotBeforeUpdate(): number[] {
    this.hadFocus = this.spots.slice(0, 1).some((form) => form.contains(document.activeElement))
    return this.spots.map((spot) => spot.getBoundingClientRect().top)
  }

  componentDidUpdate(_props: unknown, _state: unknown, tops: number[]) {
    const nearest = this.spots.findIndex((spot) => spot.isConnected)
    const [spot, top] = [this.spots[nearest], tops[nearest]]
    if (spot === undefined || top === undefined) return
    const moved = spot.getBoundingClientRect().top - top
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' })
    // The button pressed was replaced: a keyboard carries on from the same spot, not from the top of the page.
    if (!this.hadFocus || document.activeElement !== document.body) return
    for (const near of this.spots.slice(nearest)) {
      const button = near.querySelector('button')
      if (button) return button.focus({ preventScroll: true })
    }
  }

  componentWillUnmount() {
    clearTimeout(this.timer)
  }

  render() {
    const { saved, problem } = this.state
    return (
      <Tap.Provider value={this.tap}>
        {/* The browser's own way of holding the place would move the page a second time. */}
        <div className="[overflow-anchor:none]">{this.props.children}</div>
        <div role="status" className="pointer-events-none fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center md:bottom-6">
          {saved ? (
            <p className="rounded-xl bg-[var(--color-ahead-soft)] px-4 py-2 text-sm font-medium text-[var(--color-ahead)] shadow-lg">Saved</p>
          ) : problem === null ? null : (
            <div className="pointer-events-auto flex max-w-lg items-center gap-1 rounded-xl bg-[var(--color-behind-soft)] pr-1 shadow-lg">
              <Problem>{problem}</Problem>
              <button type="button" onClick={this.clear} className="min-h-11 shrink-0 px-3 text-sm font-medium text-[var(--color-behind)]">
                Got it
              </button>
            </div>
          )}
        </div>
      </Tap.Provider>
    )
  }
}

/** A form that saves and leaves the page where it is. Inside `StayPut` only. */
export function StayForm({ action, className = '', children }: { action: StayAction; className?: string; children: ReactNode }) {
  const { tapped, answered } = useContext(Tap)
  const [saving, setSaving] = useState(false)
  return (
    <form
      aria-busy={saving}
      className={`${className} aria-busy:pointer-events-none aria-busy:opacity-60`}
      onSubmit={(e) => {
        // The answer comes back to the page, so the page keeps its place.
        tapped(e.currentTarget)
        setSaving(true)
      }}
      action={async (formData: FormData) => {
        try {
          answered(await action(formData))
        } catch {
          answered('That was not saved. Check your connection and try again.')
        } finally {
          setSaving(false)
        }
      }}
    >
      {children}
    </form>
  )
}
