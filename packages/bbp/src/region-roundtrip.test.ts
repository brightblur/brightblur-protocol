import { generateKeypair } from '@brightblur/crypto';
import { describe, expect, it } from 'vitest';
import { bbpDecode } from './decoder';
import { bbpEncode, bbpEncodeContainer, bbpEncodeLowLevel } from './encoder';
import type { BbpEncodeInput } from './types';

describe('BBP entities', () => {
	it('encodes and opens a protected region', async () => {
		const recipient = await generateKeypair();
		const pixels = Uint8Array.of(1, 2, 3, 4);
		const container = await bbpEncodeLowLevel({
			base: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
			regions: [{
				bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
				epoch: 7,
				pixels,
				recipientPublicKey: recipient.publicKey
			}],
			intersections: []
		});

		const decoded = await bbpDecode(container, [recipient.privateKey]);

		expect(decoded.regions).toHaveLength(1);
		expect(decoded.regions[0]).toMatchObject({
			kind: 'region',
			bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
			epoch: 7,
			pixels
		});
	});

	it('opens an intersection only when every recipient key is available', async () => {
		const recipients = await Promise.all([generateKeypair(), generateKeypair(), generateKeypair()]);
		const pixels = Uint8Array.of(9, 8, 7, 6);
		const container = await bbpEncodeLowLevel({
			base: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
			regions: [],
			intersections: [{
				bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
				pixels,
				recipients: recipients.map(({ publicKey }, epoch) => ({ publicKey, epoch }))
			}]
		});

		for (let missing = 0; missing < recipients.length; missing++) {
			const keys = recipients
				.filter((_, index) => index !== missing)
				.map(({ privateKey }) => privateKey);
			expect((await bbpDecode(container, keys)).intersections).toHaveLength(0);
		}

		const decoded = await bbpDecode(container, recipients.map(({ privateKey }) => privateKey));
		expect(decoded.intersections).toHaveLength(1);
		expect(decoded.intersections[0]).toMatchObject({
			kind: 'intersection',
			bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
			epochs: [0, 1, 2],
			pixels
		});
	});

	it('emits an ACL entry for every intersection recipient', async () => {
		const recipients = await Promise.all([generateKeypair(), generateKeypair(), generateKeypair()]);
		const { entityAcls } = await bbpEncodeContainer({
			base: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
			regions: [],
			intersections: [{
				bbox: { x: 0, y: 0, width: 1, height: 1 },
				pixels: Uint8Array.of(1),
				recipients: recipients.map(({ publicKey }, epoch) => ({
					publicKey,
					epoch,
					groupId: `group-${epoch}`
				}))
			}]
		});

		expect(entityAcls).toEqual([{
			kind: 'intersection',
			index: 0,
			groups: [
				{ groupId: 'group-0', epochGeneration: 0 },
				{ groupId: 'group-1', epochGeneration: 1 },
				{ groupId: 'group-2', epochGeneration: 2 }
			]
		}]);
	});

	it('rejects unsupported payload versions before attempting to open entities', async () => {
		const recipient = await generateKeypair();
		const container = await bbpEncodeLowLevel({
			base: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
			regions: [{
				bbox: { x: 0, y: 0, width: 1, height: 1 },
				epoch: 1,
				pixels: Uint8Array.of(1),
				recipientPublicKey: recipient.publicKey
			}],
			intersections: [],
			version: 999
		});

		await expect(bbpDecode(container, [recipient.privateKey])).rejects.toThrow('unsupported payload version');
	});

	it('reports the total entity count even when only one entity opens', async () => {
		const [recipient, other] = await Promise.all([generateKeypair(), generateKeypair()]);
		const container = await bbpEncodeLowLevel({
			base: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
			regions: [recipient, other].map(({ publicKey }, epoch) => ({
				bbox: { x: epoch * 0.5, y: 0, width: 0.5, height: 1 },
				epoch,
				pixels: Uint8Array.of(epoch),
				recipientPublicKey: publicKey
			})),
			intersections: []
		});

		const decoded = await bbpDecode(container, [recipient.privateKey]);
		expect(decoded.regions).toHaveLength(1);
		expect(decoded.entityCount).toBe(2);
	});

	it('requires the uploader recovery wrap on the conforming authoring API', async () => {
		const recipient = await generateKeypair();
		const missingUploader = {
			base: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
			regions: [{
				bbox: { x: 0, y: 0, width: 1, height: 1 },
				epoch: 0,
				pixels: Uint8Array.of(1),
				recipientPublicKey: recipient.publicKey
			}],
			intersections: []
		} as unknown as BbpEncodeInput;

		await expect(bbpEncode(missingUploader)).rejects.toThrow('uploader');
	});

	it('rejects an entity transplanted onto a different safe base', async () => {
		const recipient = await generateKeypair();
		const base = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x01, 0xff, 0xd9);
		const container = await bbpEncodeLowLevel({
			base,
			regions: [{
				bbox: { x: 0, y: 0, width: 1, height: 1 },
				epoch: 1,
				pixels: Uint8Array.of(1),
				recipientPublicKey: recipient.publicKey
			}],
			intersections: []
		});
		const transplanted = new Uint8Array(container);
		for (let index = 2; index < transplanted.length - 4; index++) {
			if (transplanted[index] === 0xff && transplanted[index + 1] === 0xe0) {
				transplanted[index + 4] ^= 0xff;
				break;
			}
		}

		await expect(bbpDecode(transplanted, [recipient.privateKey])).rejects.toThrow('safe base hash');
	});
});
