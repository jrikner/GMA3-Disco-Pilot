import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {index:'index.html','genre-proof':'src/audio/genreProof.js'},
      preserveEntrySignatures: 'exports-only',
      output: {entryFileNames: entry => entry.name === 'genre-proof' ? 'genre-proof.js' : 'assets/[name]-[hash].js'},
      // Essentia WASM files are loaded at runtime from /public/models/ — not bundled
      external: [/^\/models\//],
    },
  },
  server: {
    port: 5173,
    // Builds in agent worktrees under .claude/ must not reload the running app.
    watch: { ignored: ['**/.claude/**'] },
  },
  assetsInclude: ['**/*.wasm'],
})
