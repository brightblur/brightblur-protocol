import { defineConfig } from 'vite-plus';

export default defineConfig({
	build: {
		rollupOptions: {
			input: {
				home: new URL('./index.html', import.meta.url).pathname,
				demo: new URL('./demo/index.html', import.meta.url).pathname,
				spec: new URL('./spec/index.html', import.meta.url).pathname,
				webComponent: new URL('./web-component/index.html', import.meta.url).pathname
			}
		}
	}
});
