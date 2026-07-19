import { describe, expect, it } from 'vitest';
import { cborEncode } from './cbor';
import { decodeBodyLowLevel } from './decoder';

const validBody = {
	bbox: { x: 0, y: 0, width: 1, height: 1 },
	epoch: 0,
	pixels: Uint8Array.of(1),
	baseHash: new Uint8Array(32)
};

describe('authenticated entity body validation', () => {
	it.each([
		{ x: -0.01, y: 0, width: 1, height: 1 },
		{ x: 0, y: 0, width: 0, height: 1 },
		{ x: 0.5, y: 0, width: 0.51, height: 1 },
		{ x: 0, y: 0.5, width: 1, height: 0.51 }
	])('rejects invalid normalised geometry %#', (bbox) => {
		expect(() => decodeBodyLowLevel(cborEncode({ ...validBody, bbox }))).toThrow('bounding box');
	});

	it.each([-1, 1.5])('rejects invalid epochs (%s)', (epoch) => {
		expect(() => decodeBodyLowLevel(cborEncode({ ...validBody, epoch }))).toThrow('epoch');
	});

	it('requires an exact SHA-256 safe-base hash', () => {
		expect(() => decodeBodyLowLevel(cborEncode({ ...validBody, baseHash: new Uint8Array(31) }))).toThrow(
			'safe-base hash'
		);
	});

	it('rejects oversized decrypted pixel payloads', () => {
		expect(() => decodeBodyLowLevel(cborEncode({
			...validBody,
			pixels: new Uint8Array(8 * 1024 * 1024 + 1)
		}))).toThrow('pixel payload');
	});
});
