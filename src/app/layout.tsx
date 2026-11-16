import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '看山问诊 · 带前提条件的技术排障',
  description: '知乎上的答案不缺，缺的是——这个答案对我还成立吗',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
