import { describe, expect, it } from 'vitest';
import { cborEncode } from './cbor';
import { detectBbpCarrier, embedBbpPayload } from './container';
import { bbpDecode } from './decoder';

const jpegBase = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);

function containerWith(entities: unknown[]): Uint8Array {
	return embedBbpPayload(jpegBase, cborEncode({ v: 1, entities } as never));
}

describe('BBP resource limits', () => {
	it('rejects image carriers larger than 32 MiB before parsing', () => {
		const oversized = new Uint8Array(32 * 1024 * 1024 + 1);
		oversized.set([0xff, 0xd8, 0xff, 0xda], 0);
		expect(detectBbpCarrier(oversized)).toBeNull();
	});

	it('rejects more than 256 encrypted entities', async () => {
		const entities = Array.from({ length: 257 }, () => ({
			kind: 'region',
			body: new Uint8Array(),
			wraps: []
		}));
		await expect(bbpDecode(containerWith(entities), [])).rejects.toThrow('entity limit');
	});

	it('rejects more than 16 wraps on one entity', async () => {
		const entity = { kind: 'region', body: new Uint8Array(), wraps: Array(17).fill(new Uint8Array()) };
		await expect(bbpDecode(containerWith([entity]), [])).rejects.toThrow('wrap limit');
	});

	it('rejects more than 32 candidate private keys', async () => {
		const keys = Array.from({ length: 33 }, () => new Uint8Array(32));
		await expect(bbpDecode(containerWith([]), keys)).rejects.toThrow('private-key limit');
	});
});
