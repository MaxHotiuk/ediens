/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // Dark Botanical Obsidian tokens
        obsidian: {
          canvas: '#0A0D0B',
          deep: '#0D110F',
          card: '#141916',
          elevated: '#181E1B',
          row: '#151A17',
          track: '#262D29',
        },
        botanical: {
          lime: '#C8F560',
          mint: '#52D6A8',
          sage: '#7E8B84',
          glow: '#2C4A38',
          mist: '#F3F6F4',
        },
        macro: {
          calories: '#B8F068',
          protein: '#E85D5D',
          carbs: '#9B8AFB',
          fat: '#9FE870',
        },
        fefo: {
          fresh: '#52D6A8',
          warning: '#EAB34B',
          critical: '#E85D5D',
          expired: '#5A655F',
        },
        // Legacy aliases preserved for smooth transition across waves
        background: '#0A0D0B',
        surface: {
          DEFAULT: '#141916',
          subtle: '#181E1B',
          hover: '#262D29',
        },
        border: {
          DEFAULT: 'rgba(255, 255, 255, 0.06)',
          subtle: 'rgba(255, 255, 255, 0.10)',
          bright: 'rgba(255, 255, 255, 0.16)',
        },
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
      },
      borderRadius: {
        card: '24px',
        media: '16px',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0', transform: 'scale(0.98)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        slideUp: {
          from: { opacity: '0', transform: 'translateY(14px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        slideDown: {
          from: { opacity: '0', transform: 'translateY(-10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        pulseSubtle: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.6' },
        },
      },
      animation: {
        'fade-in': 'fadeIn 0.18s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'slide-up': 'slideUp 0.24s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'slide-down': 'slideDown 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'pulse-subtle': 'pulseSubtle 2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
