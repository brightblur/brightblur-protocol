import { describe, it, expect } from 'vitest';
import { sha256Hex } from './index';

describe('sha256Hex', () => {
	it('hashes the empty input to the known SHA-256 of zero bytes', async () => {
		expect(await sha256Hex(new Uint8Array(0))).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
		);
	});

	it('hashes "abc" to its canonical NIST SHA-256 vector', async () => {
		expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
		);
	});

	it('produces a 64-char lowercase hex string', async () => {
		expect(await sha256Hex(new Uint8Array([1, 2, 3]))).toMatch(/^[0-9a-f]{64}$/);
	});
});
