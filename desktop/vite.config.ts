import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
    // Split the heavyweight libraries out of the app chunk: the terminal engine
    // and the icon set are large but change rarely, so separate chunks parse in
    // parallel and stay cached across app updates.
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@xterm')) return 'xterm';
          if (id.includes('@phosphor-icons')) return 'icons';
          if (id.includes('react-dom') || id.includes('scheduler')) return 'react';
          if (id.includes('/react/') || id.includes('\\react\\')) return 'react';
          return 'vendor';
        },
      },
    },
  },
});
