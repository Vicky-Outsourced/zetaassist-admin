import { Suspense } from 'react';
import { CustomRequestsView } from '@/features/custom-requests/CustomRequestsView';

export default function CustomRequestsPage() {
  return (
    <Suspense fallback={<div className="py-12 text-sm text-slate-500">Loading custom requests...</div>}>
      <CustomRequestsView />
    </Suspense>
  );
}
