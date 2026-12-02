import { defineConfig } from 'vite';

// One ES module with its dependencies inside, for pages without a bundler:
// <script type="module"> import { render } from './textophy-md.js'
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: () => 'textophy-md.js' },
    minify: 'oxc',
  },
});
