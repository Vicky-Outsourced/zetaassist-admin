import { Suspense } from 'react';
import { StoreOnboardingView } from '@/features/stores/StoreOnboardingView';

export default function StoreOnboardingPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6 text-sm text-slate-600">Loading store onboarding wizard...</div>
      }
    >
      <StoreOnboardingView />
    </Suspense>
  );
}
