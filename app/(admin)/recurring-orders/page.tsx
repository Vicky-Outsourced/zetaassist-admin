import { Suspense } from 'react';
import { RecurringOrdersView } from '@/features/recurring/RecurringOrdersView';

export default function RecurringOrdersPage() {
  return (
    <Suspense fallback={<div className="py-12 text-sm text-slate-500">Loading recurring orders...</div>}>
      <RecurringOrdersView />
    </Suspense>
  );
}
