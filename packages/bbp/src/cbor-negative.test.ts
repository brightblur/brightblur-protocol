import { describe, expect, it } from 'vitest';
import { cborDecode } from './cbor';

describe('deterministic CBOR rejection', () => {
	it('rejects binary32 numbers because BBP non-integers use binary64', () => {
		expect(() => cborDecode(Uint8Array.of(0xfa, 0x3f, 0xc0, 0x00, 0x00))).toThrow('binary32');
	});

	it('rejects duplicate map keys', () => {
		expect(() => cborDecode(Uint8Array.of(0xa2, 0x61, 0x76, 0x01, 0x61, 0x76, 0x01))).toThrow('duplicate');
	});

	it('rejects non-shortest integer heads', () => {
		expect(() => cborDecode(Uint8Array.of(0x18, 0x17))).toThrow('shortest');
	});
});
