import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'AI Sales Consultant',
  description: 'Consultative website sales assistant',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
