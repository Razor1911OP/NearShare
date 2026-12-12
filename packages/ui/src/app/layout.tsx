import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '../styles.css';
import { ThemeProvider } from '@/features/shell/use-theme';

export const metadata: Metadata = {
  title: 'NearShare — Local devices, one shared surface',
  description: 'Share files, clipboard and notes across your local network.',
  icons: { icon: '/favicon.png', apple: '/apple-touch-icon.png' },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><ThemeProvider>{children}</ThemeProvider></body></html>;
}
