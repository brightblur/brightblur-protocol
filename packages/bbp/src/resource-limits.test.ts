import { describe, expect, it } from 'vitest';
import { cborEncode } from './cbor';
import { detectBbpCarrier, embedBbpPayload } from './container';
import { bbpDecode } from './decoder';
import { bbpEncode } from './encoder';

const jpegBase = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);

function validWrap(): Uint8Array {
	const wrap = new Uint8Array(1_193);
	wrap[0] = 0x01;
	return wrap;
}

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

	it('rejects recipient wraps with an unknown envelope version before key trials', async () => {
		const wrap = new Uint8Array(1_193);
		wrap[0] = 0x02;
		const entity = { kind: 'region', body: new Uint8Array(), wraps: [wrap] };

		await expect(bbpDecode(containerWith([entity]), [])).rejects.toThrow('envelope version');
	});

	it('rejects recipient wraps with a non-canonical length before key trials', async () => {
		const wrap = new Uint8Array(1_194);
		wrap[0] = 0x01;
		const entity = { kind: 'region', body: new Uint8Array(), wraps: [wrap] };

		await expect(bbpDecode(containerWith([entity]), [])).rejects.toThrow('exactly 1193 bytes');
	});

	it('rejects more than 32 candidate private keys', async () => {
		const keys = Array.from({ length: 33 }, () => new Uint8Array(32));
		await expect(bbpDecode(containerWith([]), keys)).rejects.toThrow('private-key limit');
	});

	it('rejects malformed candidate private-key lengths', async () => {
		await expect(bbpDecode(containerWith([]), [new Uint8Array(31)])).rejects.toThrow('exactly 32 bytes');
	});

	it('stops anonymous recipient trials at the global attempt budget', async () => {
		const entity = {
			kind: 'region',
			body: new Uint8Array(),
			wraps: Array.from({ length: 16 }, validWrap)
		};
		const keys = Array.from({ length: 32 }, () => new Uint8Array(32));
		await expect(bbpDecode(containerWith(Array(9).fill(entity)), keys)).rejects.toThrow(
			'unwrap-attempt limit'
		);
	});

	it('skips unknown outer entity kinds for forward compatibility', async () => {
		const entity = { kind: 'future-kind', body: new Uint8Array(), wraps: [] };
		const decoded = await bbpDecode(containerWith([entity]), []);

		expect(decoded.entityCount).toBe(1);
		expect(decoded.regions).toEqual([]);
		expect(decoded.intersections).toEqual([]);
	});

	it('rejects more than 256 entities before authoring crypto work', async () => {
		const regions = Array.from({ length: 257 }, () => ({
			bbox: { x: 0, y: 0, width: 1, height: 1 },
			epoch: 0,
			pixels: Uint8Array.of(1),
			recipientPublicKey: new Uint8Array(1216),
			uploaderPublicKey: new Uint8Array(1216)
		}));
		await expect(bbpEncode({ base: jpegBase, regions, intersections: [] })).rejects.toThrow('entity limit');
	});

	it('rejects aggregate authoring input beyond the container budget', async () => {
		const regions = Array.from({ length: 4 }, () => ({
			bbox: { x: 0, y: 0, width: 1, height: 1 },
			epoch: 0,
			pixels: new Uint8Array(8 * 1024 * 1024),
			recipientPublicKey: new Uint8Array(1216),
			uploaderPublicKey: new Uint8Array(1216)
		}));

		await expect(bbpEncode({ base: jpegBase, regions, intersections: [] })).rejects.toThrow(
			'aggregate byte limit'
		);
	}, 30_000);

	it('rejects invalid geometry before authoring crypto work', async () => {
		await expect(bbpEncode({
			base: jpegBase,
			regions: [{
				bbox: { x: 0.9, y: 0, width: 0.2, height: 1 },
				epoch: 0,
				pixels: Uint8Array.of(1),
				recipientPublicKey: new Uint8Array(1216),
				uploaderPublicKey: new Uint8Array(1216)
			}],
			intersections: []
		})).rejects.toThrow('bounding box');
	});
});
