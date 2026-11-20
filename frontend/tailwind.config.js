/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    // BMW M: sharp rectangles by default, circles reserved for icon controls.
    borderRadius: {
      none: '0px',
      sm: '0px',
      DEFAULT: '0px',
      md: '0px',
      lg: '0px',
      xl: '0px',
      '2xl': '0px',
      '3xl': '0px',
      full: '9999px',
    },
    extend: {
      colors: {
        bg: 'rgb(var(--mg-bg) / <alpha-value>)',
        panel: 'rgb(var(--mg-panel) / <alpha-value>)',
        panelAlt: 'rgb(var(--mg-panel-alt) / <alpha-value>)',
        line: 'rgb(var(--mg-line) / <alpha-value>)',
        ink: 'rgb(var(--mg-ink) / <alpha-value>)',
        muted: 'rgb(var(--mg-muted) / <alpha-value>)',
        accent: 'rgb(var(--mg-accent) / <alpha-value>)',
        normal: 'rgb(var(--mg-normal) / <alpha-value>)',
        warning: 'rgb(var(--mg-warning) / <alpha-value>)',
        critical: 'rgb(var(--mg-critical) / <alpha-value>)',
        mLight: 'rgb(var(--mg-m-light) / <alpha-value>)',
        mDark: 'rgb(var(--mg-m-dark) / <alpha-value>)',
        mRed: 'rgb(var(--mg-m-red) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'BMWTypeNextLatin', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['Inter', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
      },
      letterSpacing: {
        machined: '0.14em',
      },
      boxShadow: {
        panel: 'none',
      },
    },
  },
  plugins: [],
};
