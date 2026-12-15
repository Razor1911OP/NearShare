import { AppFrame } from '@/features/shell/app-frame';
export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '../styles.css';
import { ThemeProvider } from '@/features/shell/use-theme';

export const metadata: Metadata = {
  title: 'NearShare — Local devices, one shared surface',
  description: 'Share files, clipboard and notes across your local network.',
  manifest: "/nearshare.webmanifest",
  icons: { icon: '/favicon.png', apple: '/apple-touch-icon.png' },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><ThemeProvider><AppFrame>{children}</AppFrame></ThemeProvider></body></html>;
}
