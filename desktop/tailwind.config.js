/**
 * HFCode — final Swiss-hardware Bento tokens.
 *
 * Tailwind v4 reads theme tokens from `@theme` in `src/client/index.css`, and this
 * file mirrors them for JS consumers. `index.css` pulls it in with `@config`, so
 * the palette, radii and fonts cannot drift between the two.
 */
export default {
  content: ['./index.html', './src/client/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        chassis: '#191919',
        tile: '#212121',
        tile2: '#2B2B2B',
        subtile: '#2B2B2B',
        edge: '#323232',
        edge2: '#323232',
        ink: '#ECECEC',
        paper: '#F2F2F0',
        stone: '#A3A3A3',
        blue: '#3B82F6',
        blue2: '#2E6BFF',
        yellow: '#FFD60A',
        verm: '#D97757',
        green: '#22C55E',
        /* legacy aliases so shared primitives keep working */
        canvas: '#191919',
        panel: '#212121',
        card: '#2B2B2B',
        card2: '#2B2B2B',
        line: '#323232',
        line2: '#323232',
        muted: '#A3A3A3',
        dim: '#7A7A7A',
        pill: '#2B2B2B',
        add: '#22C55E',
        del: '#FF451A',
        accent: '#3B82F6',
      },
      borderRadius: {
        bento: '22px',
        cassette: '18px',
        workspace: '16px',
        sub: '14px',
        chip: '8px',
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
};
