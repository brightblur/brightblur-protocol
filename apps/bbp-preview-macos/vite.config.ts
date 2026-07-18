import { defineConfig } from 'vite-plus';

export default defineConfig({
	plugins: [
		{
			name: 'bbp-macos-file-assets',
			transformIndexHtml(html) {
				return html
					.replace(/\s+crossorigin(?=[\s>])/g, '')
					.replace('type="module"', 'defer');
			}
		}
	],
	base: './',
	build: {
		outDir: 'Sources/BBPPreviewMacOS/Resources/web',
		emptyOutDir: true,
		rollupOptions: {
			output: {
				format: 'iife',
				inlineDynamicImports: true
			}
		}
	}
});
