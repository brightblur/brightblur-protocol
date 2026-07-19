import { describe, it, expect } from 'vitest';
import { splitKey, combineKey } from './index';

describe('splitKey', () => {
	it('returns two Uint8Array halves, each exactly 32 bytes', async () => {
		const [a, b] = await splitKey();
		expect(a).toBeInstanceOf(Uint8Array);
		expect(b).toBeInstanceOf(Uint8Array);
		expect(a.byteLength).toBe(32);
		expect(b.byteLength).toBe(32);
	});

	it('returns the requested number of shares', async () => {
		const shares = await splitKey(4);
		expect(shares).toHaveLength(4);
		expect(shares.every((share) => share.byteLength === 32)).toBe(true);
	});

	it('rejects more shares than one BBP entity may carry', async () => {
		await expect(splitKey(17)).rejects.toThrow('between 2 and 16');
	});

	it('produces two distinct halves within a single call', async () => {
		// XOR of two identical halves is all-zeros, which would leak the content
		// key rather than protect it — the halves within one call must differ.
		const [a, b] = await splitKey();
		expect(Array.from(a)).not.toEqual(Array.from(b));
	});

	it('does not return all-zero halves', async () => {
		const [a, b] = await splitKey();
		const zero = new Array(32).fill(0);
		expect(Array.from(a)).not.toEqual(zero);
		expect(Array.from(b)).not.toEqual(zero);
	});

	it('produces different halves on consecutive calls (randomness sanity)', async () => {
		const [a1, b1] = await splitKey();
		const [a2, b2] = await splitKey();
		expect(Array.from(a1)).not.toEqual(Array.from(a2));
		expect(Array.from(b1)).not.toEqual(Array.from(b2));
	});
});

describe('combineKey', () => {
	it('produces the bitwise XOR of its inputs, byte by byte', () => {
		const a = new Uint8Array(32);
		const b = new Uint8Array(32);
		for (let i = 0; i < 32; i++) {
			a[i] = i;
			b[i] = 0xff - i;
		}
		const combined = combineKey([a, b]);
		expect(combined.byteLength).toBe(32);
		for (let i = 0; i < 32; i++) {
			expect(combined[i]).toBe(a[i] ^ b[i]);
		}
	});

	it('combines every supplied share', () => {
		const shares = [
			new Uint8Array(32).fill(0x0f),
			new Uint8Array(32).fill(0x33),
			new Uint8Array(32).fill(0x55)
		];
		expect(combineKey(shares)).toEqual(new Uint8Array(32).fill(0x69));
	});

	it('is self-inverse: combineKey(a, combineKey(a, b)) reconstructs b', () => {
		// XOR remains self-inverse for the two-share case.
		const a = new Uint8Array(32);
		const b = new Uint8Array(32);
		for (let i = 0; i < 32; i++) {
			a[i] = (i * 7) & 0xff;
			b[i] = (i * 13 + 5) & 0xff;
		}
		const k = combineKey([a, b]);
		const recovered = combineKey([a, k]);
		expect(Array.from(recovered)).toEqual(Array.from(b));
	});

	it('is commutative: combineKey(a, b) equals combineKey(b, a)', () => {
		const a = new Uint8Array(32);
		const b = new Uint8Array(32);
		for (let i = 0; i < 32; i++) {
			a[i] = (i * 7) & 0xff;
			b[i] = (i * 13 + 5) & 0xff;
		}
		expect(Array.from(combineKey([a, b]))).toEqual(Array.from(combineKey([b, a])));
	});

	it('returns a fresh buffer that does not alias or mutate either input', () => {
		// The publish path wraps every share after combining, so combineKey must
		// never touch its inputs.
		const a = new Uint8Array(32);
		const b = new Uint8Array(32);
		for (let i = 0; i < 32; i++) {
			a[i] = (i + 1) & 0xff;
			b[i] = (i * 3) & 0xff;
		}
		const aBefore = Array.from(a);
		const bBefore = Array.from(b);
		const out = combineKey([a, b]);
		out.fill(0xff);
		expect(Array.from(a)).toEqual(aBefore);
		expect(Array.from(b)).toEqual(bBefore);
	});

	it('throws if the first half is not exactly 32 bytes', () => {
		expect(() => combineKey([new Uint8Array(31), new Uint8Array(32)])).toThrow();
	});

	it('throws if the second half is not exactly 32 bytes', () => {
		expect(() => combineKey([new Uint8Array(32), new Uint8Array(33)])).toThrow();
	});

	it('throws if every share is empty', () => {
		expect(() => combineKey([new Uint8Array(0), new Uint8Array(0)])).toThrow();
	});
});

describe('splitKey + combineKey round-trip', () => {
	it('combines to a 32-byte key distinct from either half', async () => {
		const [a, b] = await splitKey();
		const combined = combineKey([a, b]);
		expect(combined.byteLength).toBe(32);
		expect(Array.from(combined)).not.toEqual(Array.from(a));
		expect(Array.from(combined)).not.toEqual(Array.from(b));
	});
});
