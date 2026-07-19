import { describe, expect, it } from 'vitest';
import { encrypt, generateKeypair } from './index';

describe('multi-group Rust/WASM encryption', () => {
	it('does not expose the raw content key to callers', async () => {
		const recipient = await generateKeypair();
		const result = await encrypt(new Uint8Array([1, 2, 3, 4]), [recipient.publicKey]);

		expect(result).not.toHaveProperty('contentKey');
	});

	it('rejects malformed recipient keys before returning a ciphertext', async () => {
		const good = await generateKeypair();
		await expect(encrypt(new Uint8Array([1, 2, 3, 4]), [good.publicKey, new Uint8Array(40)])).rejects.toThrow();
	});
});
