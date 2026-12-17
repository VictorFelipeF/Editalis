import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const sharedAlias = resolve(import.meta.dirname, 'src/shared');

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@shared': sharedAlias
      }
    },
    build: {
      externalizeDeps: false
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': sharedAlias
      }
    },
    build: {
      isolatedEntries: true,
      externalizeDeps: false,
      rolldownOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs'
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve(import.meta.dirname, 'src/renderer'),
        '@shared': sharedAlias
      }
    },
    plugins: [react(), tailwindcss()]
  }
});
