import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vite-plus/test';

describe('BBP viewer default mode', () => {
	it('shows the revealed image unless another mode is requested', async () => {
		const source = await readFile(new URL('./index.ts', import.meta.url), 'utf8');

		expect(source).toContain(':host(:not([compare]):not([mask-only])) .panel:last-of-type { display: none; }');
	});
});
