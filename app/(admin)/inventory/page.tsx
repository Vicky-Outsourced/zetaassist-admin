import { Suspense } from 'react';
import { InventoryView } from '@/features/inventory/InventoryView';

export default function InventoryPage() {
  return (
    <Suspense fallback={<div className="py-12 text-sm text-slate-500">Loading inventory...</div>}>
      <InventoryView />
    </Suspense>
  );
}
