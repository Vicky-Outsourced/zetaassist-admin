import { Suspense } from 'react';
import { AdminShell } from '@/components/layout/AdminShell';
import { SourcingOperationsView } from '@/features/sourcing/SourcingOperationsView';

export default function SourcingPage() {
  return (
    <AdminShell>
      <Suspense
        fallback={
          <div className="text-sm text-slate-500 py-8">Loading order sourcing workspace...</div>
        }
      >
        <SourcingOperationsView />
      </Suspense>
    </AdminShell>
  );
}
