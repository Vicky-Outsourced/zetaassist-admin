import { Suspense } from 'react';
import { BookingsView } from '@/features/bookings/BookingsView';

export default function BookingsPage() {
  return (
    <Suspense fallback={<div className="py-12 text-sm text-slate-500">Loading bookings...</div>}>
      <BookingsView />
    </Suspense>
  );
}
