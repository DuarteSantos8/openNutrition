import { Suspense } from 'react'
import { AppProvider } from '@/components/AppProvider'
import { TabBar } from '@/components/TabBar'
import { Toaster } from '@/components/ui'
import { OfflineBanner } from '@/components/OfflineBanner'
import { OnboardGate } from '@/components/OnboardGate'
import { PullRefresh } from '@/components/PullRefresh'
import { DocTitle } from '@/components/DocTitle'
import { PageStack } from '@/components/PageStack'
import { MealNoteFlow } from '@/components/MealNoteFlow'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <Suspense>
        <OfflineBanner />
        <OnboardGate>
          <PullRefresh />
          <MealNoteFlow>
            <PageStack>{children}</PageStack>
          </MealNoteFlow>
          <TabBar />
        </OnboardGate>
        <Toaster />
        <DocTitle />
      </Suspense>
    </AppProvider>
  )
}
