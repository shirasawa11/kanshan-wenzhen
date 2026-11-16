import type { Config } from 'tailwindcss';

export default {
  content: ['./src/app/**/*.{ts,tsx}', './src/components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        fits: { bg: '#f0fdf4', border: '#86efac', text: '#15803d' },
        conflicts: { bg: '#fef2f2', border: '#fca5a5', text: '#b91c1c' },
        unknown: { bg: '#fffbeb', border: '#fcd34d', text: '#b45309' },
      },
    },
  },
  plugins: [],
} satisfies Config;
