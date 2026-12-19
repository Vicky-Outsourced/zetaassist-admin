import { Suspense } from 'react';
import { PurchasesView } from '@/features/purchases/PurchasesView';

export default function PurchasesPage() {
  return (
    <Suspense fallback={<div className="py-12 text-sm text-slate-500">Loading purchases...</div>}>
      <PurchasesView />
    </Suspense>
  );
}
