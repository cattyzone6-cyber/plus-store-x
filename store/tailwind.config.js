/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // brand colour (Settings → Landing → accent) and the text colour that reads on it, set at runtime
        accent: { DEFAULT: v('accent'), fg: v('accent-fg') },
        bg: v('bg'),
        surface: { DEFAULT: v('surface'), 2: v('surface-2') },
        line: v('line'),
        ink: v('ink'),
        muted: v('muted'),
        faint: v('faint'),
      },
      fontFamily: {
        sans: ['Inter', '"Readex Pro"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Bricolage Grotesque"', 'Inter', '"Readex Pro"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { '4xl': '2rem' },
      boxShadow: {
        soft: '0 1px 0 rgb(255 255 255 / 0.03) inset, 0 10px 30px -18px rgb(0 0 0 / 0.8)',
        lift: '0 1px 0 rgb(255 255 255 / 0.05) inset, 0 30px 60px -24px rgb(0 0 0 / 0.85)',
      },
      keyframes: {
        'fade-up': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
        // opacity only: a transform on a page wrapper would break position:fixed inside it
        'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
        'sheet-in': { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        'pop-in': { from: { opacity: 0, transform: 'scale(.96)' }, to: { opacity: 1, transform: 'none' } },
      },
      animation: {
        'fade-up': 'fade-up .35s cubic-bezier(.2,.8,.2,1)',
        'fade-in': 'fade-in .25s ease-out',
        'sheet-in': 'sheet-in .3s cubic-bezier(.2,.8,.2,1)',
        'pop-in': 'pop-in .2s ease-out',
      },
    },
  },
  plugins: [],
};
