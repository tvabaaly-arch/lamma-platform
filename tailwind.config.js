import { readFileSync } from 'node:fs'

/** Brand tokens live in design/tokens.json (shared with the mobile app). */
const t = JSON.parse(readFileSync(new URL('./design/tokens.json', import.meta.url), 'utf8'))

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { ...t.color, coral: t.color.blush },
      fontFamily: t.font,
      boxShadow: t.shadow,
      borderRadius: { '4xl': t.radius['4xl'], '5xl': t.radius['5xl'] },
    },
  },
  plugins: [],
}
