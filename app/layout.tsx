import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, DM_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'ZetaAssist Admin Panel',
  description:
    'Operational administration panel for managing ZetaAssist customers, bookings, purchases, recurring orders, stores, catalogues, inventory, content, reports, and audit logs.',
  icons: {
    icon: [
      { url: '/branding/zetaassist-za-symbol-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/branding/zetaassist-za-symbol-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'ZetaAssist Admin Panel',
    description:
      'Operational administration panel for managing ZetaAssist customers, bookings, purchases, recurring orders, stores, catalogues, inventory, content, reports, and audit logs.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ZetaAssist Admin Panel',
    description:
      'Operational administration panel for managing ZetaAssist customers, bookings, purchases, recurring orders, stores, catalogues, inventory, content, reports, and audit logs.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakarta.variable} ${dmSans.variable} ${jetbrainsMono.variable}`}
    >
      <body
        className="font-sans bg-[#F8FAFC] text-[#0F172A] antialiased selection:bg-[#1D4ED8]/15 selection:text-[#1D4ED8]"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
