import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Libraries that change rarely get their own chunks, so an app release only
// invalidates the app chunk and the WebView keeps the vendor ones cached.
const vendorChunk = (id: string): string | undefined => {
  if (!id.includes('/node_modules/')) return undefined
  const pkg = id.split('/node_modules/').pop() ?? ''
  // tslib is shared by supabase and the radix scroll lock: in the base chunk,
  // so vendor-ui does not have to load vendor-supabase.
  if (/^(react|react-dom|scheduler|react-router|react-router-dom|tslib)\//.test(pkg)) return 'vendor-react'
  if (pkg.startsWith('@supabase/')) return 'vendor-supabase'
  if (/^(@radix-ui\/|react-remove-scroll)/.test(pkg)) return 'vendor-ui'
  return undefined
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  // Ajustes → Acerca de on the web build; the native apps show their own version.
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    rollupOptions: { output: { manualChunks: vendorChunk } },
  },
  server: {
    port: 3000,
  },
})
