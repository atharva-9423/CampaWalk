/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Editorial Cream Paper + Flat Color-Block Light Palette (inspired by 3-phone reference)
        vanilla: {
          DEFAULT: '#F2F1E8', // Warm Cream Paper canvas
          light: '#FFFFFF',   // Pure crisp white cards & inner sheets
          warm: '#EAE8DC',    // Subtle cream hover surface
        },
        oat: {
          DEFAULT: '#E8E6DA', // Soft cream section surface
          light: '#F7F6F0',   // Whisper cream surface
          soft: '#DFDCD0',
          dark: '#CBC7B8',
        },
        greige: {
          DEFAULT: '#D7D4C5', // Crisp hairline border for circular buttons & inputs
          light: '#E7E5DA',
          dark: '#66635A',    // Calm editorial metadata text
        },
        violet: {
          DEFAULT: '#6E46F4', // Electric Violet block (reference: Uber / Stage 1)
          soft: '#EDE8FE',
          deep: '#4A28B8',
        },
        lime: {
          DEFAULT: '#C7DE74', // Soft Acid Lime block (reference: Google)
          soft: '#EEF6CF',
          deep: '#3D4E0D',
        },
        mustard: {
          DEFAULT: '#F7D15C', // Warm Mustard Gold block (reference: Amazon / Stage 3)
          soft: '#FCF1C9',
          deep: '#785A06',
        },
        terracotta: {
          DEFAULT: '#D05B50', // Terracotta Coral block (reference: Stage 2)
          soft: '#F8E3E0',
          deep: '#872E26',
        },
        // Semantic aliases mapped cleanly across all existing screens
        cherry: {
          DEFAULT: '#D05B50', // Terracotta Coral (flat, strong white-text contrast)
          light: '#C24D42',
          soft: '#F8E3E0',
          deep: '#872E26',
        },
        bordeaux: {
          DEFAULT: '#1A1A1A', // Matte Charcoal Ink
          soft: '#2B2B2B',
          deep: '#111111',
        },
        teal: {
          DEFAULT: '#6E46F4', // Electric Violet primary action accent
          light: '#5D35E3',
          soft: '#EDE8FE',
          deep: '#4A28B8',
        },
        sage: {
          DEFAULT: '#487E45', // Crisp Botanical Green (readable with white text)
          light: '#3B6B38',
          soft: '#EEF6CF',    // Soft Lime wash
          deep: '#2E542B',
        },
        mutedred: {
          DEFAULT: '#D05B50', // Terracotta Coral hazard alert
          light: '#BF4E43',
          soft: '#F8E3E0',
          deep: '#872E26',
        },
        gold: {
          DEFAULT: '#F7D15C', // Warm Mustard Gold highlight
          light: '#FAE08B',
          soft: '#FCF1C9',
          deep: '#785A06',
        },
        charcoal: {
          DEFAULT: '#1F1F1D',
          muted: '#403F3B',
          light: '#5D5B54',
        },
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        card: '1.75rem',
        sheet: '2rem',
        pill: '9999px',
        squircle: '1.25rem',
      },
      // Flat editorial depth — zero colored glow effects
      boxShadow: {
        nb: '0 1px 0 rgba(26, 26, 26, 0.04)',
        'nb-sm': '0 1px 2px rgba(26, 26, 26, 0.05)',
        'nb-md': '0 10px 24px -16px rgba(26, 26, 26, 0.16)',
        'nb-lg': '0 18px 40px -20px rgba(26, 26, 26, 0.2)',
        'nb-cherry': 'none',
        'nb-gold': 'none',
        'nb-teal': 'none',
        'nb-sheet': '0 -4px 18px -12px rgba(26, 26, 26, 0.12)',
      },
    },
  },
  plugins: [],
};
