import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: {
    include: ['clipper-lib'],
  },
  build: {
    commonjsOptions: {
      include: [/clipper-lib/, /node_modules/],
    },
  },
})
