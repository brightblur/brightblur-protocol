import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('WASM secret memory hygiene', () => {
	it('does not copy returned byte vectors from allocations that are immediately freed', async () => {
		const glue = await readFile(new URL('../wasm/bbp_crypto.js', import.meta.url), 'utf8');

		expect(glue).not.toMatch(/getArrayU8FromWasm0\(ret\[0\], ret\[1\]\)\.slice\(\)/);
		expect(glue).not.toMatch(/__wbindgen_free\(ret\[0\], ret\[1\] \* 1, 1\)/);
	});
});
