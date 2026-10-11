/** @type {import('tailwindcss').Config} */
export default {
  content: ['./app.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Cairo',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
      },
      colors: {
        // Brand & Primary Palette (aligned with css/design-tokens.css #0284c7)
        primary: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          200: '#bae6fd',
          300: '#7dd3fc',
          400: '#38bdf8',
          500: '#0ea5e9',
          600: '#0284c7', // Canonical ASCPT primary
          700: '#0369a1', // Hover state
          800: '#075985',
          900: '#072032', // Dark contrast
          DEFAULT: '#0284c7',
        },
        // Semantic Success (aligned with #10b981)
        success: {
          50: '#ecfdf5',
          100: '#d1fae5',
          500: '#10b981',
          700: '#047857',
          800: '#065f46',
          DEFAULT: '#10b981',
        },
        // Semantic Warning (aligned with #f59e0b)
        warning: {
          50: '#fffbeb',
          100: '#fef3c7',
          500: '#f59e0b',
          700: '#b45309',
          800: '#92400e',
          DEFAULT: '#f59e0b',
        },
        // Semantic Danger (aligned with #ef4444)
        danger: {
          50: '#fef2f2',
          100: '#fee2e2',
          500: '#ef4444',
          700: '#b91c1c',
          800: '#991b1b',
          DEFAULT: '#ef4444',
        },
        // Surfaces & Backgrounds
        surface: {
          DEFAULT: '#ffffff',
          alt: '#f8fafc',
        },
      },
    },
  },
  plugins: [],
};
