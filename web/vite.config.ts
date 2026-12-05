import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'

/**
 * webOS and the Android WebView load the app from local files, where
 * <script type="module"> is unreliable (file:// + CORS) and old webOS
 * Chromium (53+) has no ES modules at all. We ship one classic IIFE script.
 */
function classicScript(): Plugin {
  return {
    name: 'aurora-classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, '')
        .replace(/ crossorigin/g, '')
        .replace('</body>', '<script src="./app.js"></script></body>')
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [preact(), classicScript()],
  build: {
    target: ['es2015', 'chrome53'],
    cssTarget: 'chrome53',
    modulePreload: false,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        format: 'iife',
        codeSplitting: false,
        entryFileNames: 'app.js',
        assetFileNames: '[name][extname]',
      },
    },
  },
  server: { host: true, port: 5173 },
})
