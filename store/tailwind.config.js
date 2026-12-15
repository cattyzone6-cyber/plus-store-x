/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'media',
  theme: {
    extend: {
      colors: {
        // the brand colour (Settings → Landing → accent), set at runtime as --accent "r g b"
        accent: 'rgb(var(--accent) / <alpha-value>)',
        paper: { DEFAULT: '#f6f5f1', dark: '#111214' },
        line: { DEFAULT: '#e7e5df', dark: '#26282c' },
        card: { DEFAULT: '#ffffff', dark: '#18191c' },
        muted: { DEFAULT: '#6b6a66', dark: '#9b9a96' },
      },
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Tahoma', 'Noto Sans Arabic', 'sans-serif'],
      },
      borderRadius: { '4xl': '2rem' },
    },
  },
  plugins: [],
};
