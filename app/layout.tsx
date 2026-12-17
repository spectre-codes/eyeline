import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'EYELINE · See your landing page through a stranger’s eyes',
  description:
    'Predict where first-time visitors look, commit to your own blind gaze bet, run guarded design experiments on your live page, and leave with a CSS patch and an A/B validation plan.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0c0c0e] text-zinc-100 antialiased selection:bg-amber-500/30 selection:text-amber-100">
        {children}
      </body>
    </html>
  );
}
