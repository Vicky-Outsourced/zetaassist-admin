import React from 'react';
import { AdminProviders } from '@/components/layout/AdminProviders';

export default function AdminGroupLayout({ children }: { children: React.ReactNode }) {
  return <AdminProviders>{children}</AdminProviders>;
}
