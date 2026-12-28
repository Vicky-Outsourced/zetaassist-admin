'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  CalendarClock,
  ClipboardList,
  FileCheck2,
  FileText,
  FolderTree,
  HelpCircle,
  History,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MessageSquarePlus,
  Package,
  PackageCheck,
  QrCode,
  Repeat,
  Settings,
  ShoppingBag,
  Store,
  Tag,
  Truck,
  UserCog,
  Users,
  Warehouse,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { useToast } from '@/components/ui/ToastProvider';
import { BrandLogo } from '@/components/branding/BrandLogo';

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  superAdminOnly?: boolean;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Overview',
    items: [{ label: 'Dashboard', href: '/', icon: LayoutDashboard }],
  },
  {
    heading: 'Operations',
    items: [
      { label: 'Customers', href: '/customers', icon: Users },
      { label: 'Bookings', href: '/bookings', icon: CalendarClock },
      { label: 'Purchases', href: '/purchases', icon: ShoppingBag },
      { label: 'Recurring Orders', href: '/recurring-orders', icon: Repeat },
      { label: 'Custom Requests', href: '/custom-requests', icon: MessageSquarePlus },
      { label: 'Order Sourcing', href: '/sourcing', icon: ArrowLeftRight },
      { label: 'Delivery & Fulfilment', href: '/delivery', icon: Truck },
    ],
  },
  {
    heading: 'Catalogue',
    items: [
      { label: 'Stores', href: '/stores', icon: Store },
      { label: 'Store Onboarding', href: '/stores/onboarding', icon: QrCode },
      { label: 'Store Terms', href: '/store-terms', icon: FileText },
      { label: 'Product Categories', href: '/product-categories', icon: FolderTree },
      { label: 'Products', href: '/products', icon: Package },
      { label: 'Product Offerings', href: '/store-product-offerings', icon: PackageCheck },
      { label: 'Service Categories', href: '/service-categories', icon: Layers },
      { label: 'Services', href: '/services', icon: Wrench },
      { label: 'Service Offerings', href: '/store-service-offerings', icon: ListChecks },
      { label: 'Offering History', href: '/offering-history', icon: History },
      { label: 'Inventory', href: '/inventory', icon: Warehouse },
    ],
  },
  {
    heading: 'Content',
    items: [
      { label: 'Banners', href: '/banners', icon: ImageIcon },
      { label: 'Offers', href: '/offers', icon: Tag },
      { label: 'Notifications', href: '/notifications', icon: Bell },
      { label: 'FAQs & Contact', href: '/faqs', icon: HelpCircle },
      { label: 'Media', href: '/media', icon: FileCheck2 },
    ],
  },
  {
    heading: 'Administration',
    items: [
      { label: 'Admin Users', href: '/admin-users', icon: UserCog, superAdminOnly: true },
      { label: 'Reports', href: '/reports', icon: BarChart3 },
      { label: 'Audit Logs', href: '/audit-logs', icon: ClipboardList },
      { label: 'Settings', href: '/settings', icon: Settings },
    ],
  },
];

function getBreadcrumbTitle(pathname: string): { group: string; page: string } {
  for (const grp of NAV_GROUPS) {
    for (const item of grp.items) {
      if (item.href === pathname) {
        return { group: grp.heading, page: item.label };
      }
    }
  }
  if (pathname.startsWith('/stores/')) {
    return { group: 'Catalogue', page: 'Store Details' };
  }
  return { group: 'Operations', page: 'Overview' };
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const { notify } = useToast();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);


  if (loading || !user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center gap-4">
        <BrandLogo variant="full" size="md" />
        <div className="text-sm text-slate-600">Verifying administrative session...</div>
      </div>
    );
  }

  const crumb = getBreadcrumbTitle(pathname);
  const roleLabel = user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Operations Manager';

  const handleLogout = async () => {
    await logout();
    notify('Signed out successfully.', 'info');
    router.replace('/login');
  };

  const renderNav = () => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter(
          (item) => !item.superAdminOnly || user.role === 'SUPER_ADMIN'
        );
        if (visibleItems.length === 0) return null;
        return (
          <div key={group.heading}>
            <div className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
              {group.heading}
            </div>
            <div className="space-y-0.5">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === '/stores'
                    ? pathname === '/stores' ||
                      (pathname.startsWith('/stores/') && pathname !== '/stores/onboarding')
                    : pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1D4ED8] text-white'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-[252px] shrink-0 bg-[#0F172A] text-slate-100 border-r border-slate-800 fixed inset-y-0 left-0 z-30">
        <div className="h-14 px-4 flex items-center border-b border-slate-800 shrink-0">
          <Link href="/" className="inline-flex items-center min-w-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]">
            <BrandLogo variant="compact" size="sm" tone="dark" suffix="Admin" />
          </Link>
        </div>
        {renderNav()}
        <div className="px-4 py-3 border-t border-slate-800 text-xs text-slate-400">
          <p className="font-medium text-slate-200 truncate">{user.name}</p>
          <p className="truncate">{roleLabel}</p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-950/60"
          />
          <aside className="relative z-10 w-[264px] bg-[#0F172A] text-slate-100 flex flex-col h-full">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800 gap-2">
              <Link
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex items-center min-w-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)]"
              >
                <BrandLogo variant="compact" size="sm" tone="dark" suffix="Admin" />
              </Link>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="text-slate-400 hover:text-white"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNav()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[252px]">
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                {crumb.group}
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{crumb.page}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 whitespace-nowrap">
              <span className="font-medium text-slate-900">{user.name}</span>
              <span aria-hidden="true">·</span>
              <span>{roleLabel}</span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
