import { Suspense } from 'react'
import { requireViewer } from '@/server/session'
import { AppHeader } from '@/components/shell/header'
import { AppFooter } from '@/components/shell/footer'
import { Sidebar } from '@/components/shell/sidebar'
import { BottomNav } from '@/components/shell/nav'
import { NewerBuildNotice } from '@/components/shell/newer-build-notice'
import { runningBuild } from '@/server/version'

/**
 * The shell every signed-in screen sits in.
 *
 * Phone: a top bar with the mark and the person, the page, the footer, and a
 * fixed tab bar within reach of a thumb (PRD §9). Tablet and up: the same
 * screens beside a left sidebar, the tab bar gone, the top bar naming the
 * section. One layout, two widths -- not two apps.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer()

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_minmax(0,1fr)] lg:grid-cols-[16rem_minmax(0,1fr)]">
      <Sidebar />

      {/* Bottom padding on a phone clears the fixed tab bar plus the home indicator. */}
      {/* group/shell: the footer follows a wide page's width too (has-[[data-wide]] below). */}
      <div className="group/shell flex min-h-dvh min-w-0 flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <AppHeader viewer={viewer} />
        <NewerBuildNotice revision={runningBuild().revision} />
        {/*
          One column for reading and doing (This week, Check in, Share out, Settings). A page full of
          figures holds a data-wide element (Debts, a debt, Plans, a plan, Recurring, What could we buy,
          Income, Trips) and takes the screen beside the sidebar, laying itself out in columns as it
          widens.
        */}
        <main className="mx-auto w-full max-w-2xl flex-1 px-4 pt-6 has-[[data-wide]]:max-w-[100rem] md:px-6">{children}</main>
        {/*
          On its own, because the first page of a fresh container waits here for the registry's answer
          (up to three seconds): right after an update that held back the whole page.
        */}
        <Suspense fallback={null}>
          <AppFooter />
        </Suspense>
      </div>

      <BottomNav />
    </div>
  )
}
