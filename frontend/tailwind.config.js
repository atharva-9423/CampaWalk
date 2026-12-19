/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        vanilla: {
          DEFAULT: '#F4EDE3',
          light: '#FAF6F0',
          warm: '#EDE3D5',
        },
        oat: {
          DEFAULT: '#D9CEC1',
          light: '#EBE3D9',
          soft: '#E4DACD',
          dark: '#C4B5A4',
        },
        greige: {
          DEFAULT: '#B5A69D',
          light: '#D2C6BE',
          dark: '#6D6057',
        },
        cherry: {
          DEFAULT: '#542126',
          light: '#6F2E34',
          soft: '#EEDCDD',
          deep: '#3D161A',
        },
        bordeaux: {
          DEFAULT: '#291218',
          soft: '#3D1C24',
          deep: '#190A0E',
        },
        teal: {
          DEFAULT: '#2F7775',
          light: '#3E928F',
          soft: '#D4E4E3',
          deep: '#1E5250',
        },
        sage: {
          DEFAULT: '#718B78',
          light: '#8BA391',
          soft: '#DCE5DD',
          deep: '#354E3C',
        },
        mutedred: {
          DEFAULT: '#9E3F45',
          light: '#B65359',
          soft: '#EED8D9',
          deep: '#73272C',
        },
        gold: {
          DEFAULT: '#D6C09A',
          light: '#E9DCC3',
          soft: '#F2E9D7',
          deep: '#7E6131',
        },
        charcoal: {
          DEFAULT: '#2E2E2E',
          muted: '#464240',
          light: '#5F5751',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      borderRadius: {
        card: '1.5rem',
        sheet: '1.85rem',
        pill: '9999px',
      },
      boxShadow: {
        nb: '3px 3px 0px #291218',
        'nb-sm': '2px 2px 0px #291218',
        'nb-md': '4px 4px 0px #291218',
        'nb-lg': '5px 5px 0px #291218',
        'nb-cherry': '3px 3px 0px #542126',
        'nb-gold': '3px 3px 0px #D6C09A',
        'nb-teal': '3px 3px 0px #2F7775',
        'nb-sheet': '0 -6px 0px #291218',
      },
    },
  },
  plugins: [],
};
