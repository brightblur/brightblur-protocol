import { describe, expect, it } from 'vitest';
import {
	detectBbpCarrier,
	embedBbpPayload,
	extractBbpPayload,
	stripBbpPayload
} from './container';

const payload = Uint8Array.from([0xa1, 0x61, 0x76, 0x01]);

function ascii(value: string): Uint8Array {
	return Uint8Array.from(value, (character) => character.charCodeAt(0));
}

function u32be(value: number): Uint8Array {
	return Uint8Array.from([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function u32le(value: number): Uint8Array {
	return Uint8Array.from([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		result.set(part, offset);
		offset += part.length;
	}
	return result;
}

function webpFixture(): Uint8Array {
	const frameHeader = Uint8Array.of(0, 0, 0, 0x9d, 0x01, 0x2a, 1, 0, 1, 0);
	const chunk = concat(ascii('VP8 '), u32le(frameHeader.length), frameHeader);
	return concat(ascii('RIFF'), u32le(4 + chunk.length), ascii('WEBP'), chunk);
}

function transparentLosslessWebpFixture(): Uint8Array {
	// VP8L signature, a 1 x 1 canvas, alpha-is-used bit, and version 0.
	const frameHeader = Uint8Array.of(0x2f, 0, 0, 0, 0x10);
	const chunk = concat(ascii('VP8L'), u32le(frameHeader.length), frameHeader, Uint8Array.of(0));
	return concat(ascii('RIFF'), u32le(4 + chunk.length), ascii('WEBP'), chunk);
}

function jpegFixture(): Uint8Array {
	return Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
}

function pngFixture(): Uint8Array {
	return Uint8Array.from([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
	]);
}

function heifFixture(): Uint8Array {
	const ftyp = concat(ascii('heic'), Uint8Array.of(0, 0, 0, 0), ascii('mif1'));
	return concat(u32be(8 + ftyp.length), ascii('ftyp'), ftyp);
}

describe('BBP carrier bindings', () => {
	const cases = [
		['webp', webpFixture()],
		['jpeg', jpegFixture()],
		['png', pngFixture()],
		['heif', heifFixture()]
	] as const;

	it.each(cases)('round-trips a %s carrier', (carrier, base) => {
		const extended = embedBbpPayload(base, payload);
		expect(detectBbpCarrier(base)).toBe(carrier);
		expect(detectBbpCarrier(extended)).toBe(carrier);
		expect(extractBbpPayload(extended)).toEqual(payload);
		const stripped = stripBbpPayload(extended);
		expect(extractBbpPayload(stripped)).toBeNull();
		if (carrier === 'webp') expect(detectBbpCarrier(stripped)).toBe('webp');
		else expect(stripped).toEqual(base);
	});

	it.each(cases)('replaces an existing %s BBP payload', (_carrier, base) => {
		const first = embedBbpPayload(base, Uint8Array.of(1));
		const replaced = embedBbpPayload(first, Uint8Array.of(2));

		expect(extractBbpPayload(replaced)).toEqual(Uint8Array.of(2));
		const stripped = stripBbpPayload(replaced);
		expect(extractBbpPayload(stripped)).toBeNull();
		if (_carrier === 'webp') expect(detectBbpCarrier(stripped)).toBe('webp');
		else expect(stripped).toEqual(base);
	});

	it('fragments large JPEG payloads across APP11 segments', () => {
		const largePayload = new Uint8Array(70_000);
		largePayload.fill(0x42);
		const extended = embedBbpPayload(jpegFixture(), largePayload);
		expect(extractBbpPayload(extended)).toEqual(largePayload);
		expect(stripBbpPayload(extended)).toEqual(jpegFixture());
	});

	it('rejects JPEG bindings with duplicate fragment sequence numbers', () => {
		const largePayload = new Uint8Array(70_000);
		largePayload.fill(0x42);
		const extended = embedBbpPayload(jpegFixture(), largePayload);
		const firstLength = (extended[4] << 8) | extended[5];
		const firstSegment = extended.slice(2, 4 + firstLength);
		const duplicated = concat(extended.slice(0, 2), firstSegment, extended.slice(2));

		expect(extractBbpPayload(duplicated)).toBeNull();
	});

	it('rejects PNG bindings with an invalid chunk CRC', () => {
		const extended = embedBbpPayload(pngFixture(), payload);
		const marker = new TextEncoder().encode('bBPj');
		const typeOffset = extended.findIndex((byte, index) =>
			byte === marker[0] && extended.slice(index, index + marker.length).every((value, part) => value === marker[part])
		);
		expect(typeOffset).toBeGreaterThan(0);
		const lengthOffset = typeOffset - 4;
		const length = (extended[lengthOffset] << 24) | (extended[lengthOffset + 1] << 16) |
			(extended[lengthOffset + 2] << 8) | extended[lengthOffset + 3];
		const corrupted = extended.slice();
		corrupted[typeOffset + 4 + length] ^= 0xff;

		expect(detectBbpCarrier(corrupted)).toBeNull();
		expect(extractBbpPayload(corrupted)).toBeNull();
	});

	it('promotes simple WebP to extended WebP when adding BBP metadata', () => {
		const extended = embedBbpPayload(webpFixture(), payload);

		expect(String.fromCharCode(...extended.slice(12, 16))).toBe('VP8X');
		const stripped = stripBbpPayload(extended);
		expect(String.fromCharCode(...stripped.slice(12, 16))).toBe('VP8X');
		expect(extractBbpPayload(stripped)).toBeNull();
	});

	it('preserves lossless transparency when promoting simple WebP', () => {
		const extended = embedBbpPayload(transparentLosslessWebpFixture(), payload);

		expect(String.fromCharCode(...extended.slice(12, 16))).toBe('VP8X');
		expect(extended[20] & 0x10).toBe(0x10);
	});
});
