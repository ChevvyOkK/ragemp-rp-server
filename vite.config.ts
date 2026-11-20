import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';

// CEF loads the page from package://. Module scripts on a custom scheme go through CORS checks
// that may fail there; a classic deferred script does not, so the build emits one IIFE bundle.
function classicScript(): Plugin {
  return {
    name: 'classic-script',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: (html) => html.replace(/ type="module"/g, ' defer').replace(/ crossorigin/g, ''),
  };
}

export default defineConfig({
  root: 'src/cef',
  base: './',
  plugins: [vue(), classicScript()],
  build: {
    outDir: '../../server-files/client_packages/cef',
    emptyOutDir: true,
    target: 'es2020',
    modulePreload: false,
    rollupOptions: { output: { format: 'iife' } },
  },
});
