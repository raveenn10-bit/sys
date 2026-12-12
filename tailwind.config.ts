/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: '#070E1A',
          900: '#0B1628',
          800: '#142D4E',
          700: '#1D3E6B',
          600: '#27528C',
        },
        gold: {
          300: '#EBD3A3',
          400: '#DFC083',
          500: '#D6AE65',
          600: '#BA9047',
        },
        brand: {
          blue: '#2563EB',
          success: '#16A34A',
          warning: '#F59E0B',
          danger: '#DC2626',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', '"Plus Jakarta Sans"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        premium: '0 10px 30px -10px rgba(11, 22, 40, 0.16)',
        gold: '0 8px 24px -8px rgba(214, 174, 101, 0.35)',
      },
    },
  },
  plugins: [],
};
