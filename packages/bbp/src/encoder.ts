/**
 * BBP encoder (client-side, publish time).
 *
 * Takes the redacted base bytes (plaintext, from `renderBaseImage`) plus the
 * set of protected regions and intersections, seals each entity's body — with the
 * bounding box now INSIDE the AEAD (the opacity change, format.md §5) — CBOR-
 * encodes the shuffled Payload (format.md §4), and embeds it in a JUMBF box
 * inside the selected image carrier.
 *
 * This slice REUSES the existing `@brightblur/crypto` envelopes verbatim:
 *   - a `region` entity is `encrypt(body, [groupPub, uploaderPub])` →
 *     `{ ciphertext, wrappedKeys }`, i.e. BBP's exact DEK-plus-wraps shape (a fresh
 *     content key seals the body; TWO hybrid wraps release it — one to the tagged
 *     group's epoch key, one to the uploader's own account key, format.md §8). Either
 *     wrap alone recovers the DEK, so the uploader keeps access to the regions in their
 *     own photo without ever holding the group key. `wraps` is `[group, uploader]`, a
 *     constant count that leaks no audience size. The low-level encoder can deliberately
 *     omit the uploader wrap when building interoperability and negative fixtures.
 *   - an `intersection` entity uses the N-party split-key construction:
 *     `K = share[0] ⊕ ... ⊕ share[n]`, with one independently wrapped share per
 *     recipient group.
 * The shared Rust crypto core generates the key shares. The X-Wing profile and
 * anonymous wrap construction are unchanged.
 */

import { combineKey, encrypt, encryptWithContentKey, sha256Bytes, splitKey } from '@brightblur/crypto';
import { cborEncode, type CborValue } from './cbor';
import { embedBbpPayload, normaliseBbpBase } from './container';
import {
	BBP_VERSION,
	type BbpEncodeInput,
	type BbpLowLevelEncodeInput,
	type BbpLowLevelRegionInput,
	type BbpIntersectionInput,
	type BbpContainerEncodeInput,
	type BbpLowLevelContainerEncodeInput,
	type BbpEncodeContainerResult,
	type EntityAcl,
	type BoundingBox
} from './types';
import { BBP_LIMITS } from './limits';

const XWING_PUBLIC_KEY_BYTES = 1216;
const CONTENT_ENCRYPTION_OVERHEAD_BYTES = 24 + 16;
const ENTITY_ENCODING_OVERHEAD_BYTES = 512;
const PAYLOAD_ENCODING_OVERHEAD_BYTES = 64;

interface CborEntity {
	kind: string;
	body: Uint8Array;
	wraps: Uint8Array[];
}

function bboxToCbor(bbox: BoundingBox): CborValue {
	// Fixed key order; values may be integer or fractional (float64) — both
	// round-trip losslessly through the codec.
	return { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height };
}

/** Body plaintext = `{ bbox, landmarks?, epoch, pixels }` (format.md §5).
 *  Exported so other seal paths build a region-entity body the same way
 *  publish does (the bbox lives inside the AEAD, never a plaintext wire field). */
export function encodeBodyLowLevel(
	bbox: BoundingBox,
	epoch: number,
	pixels: Uint8Array,
	baseHash: Uint8Array,
	landmarks?: Uint8Array
): Uint8Array {
	const body: { [k: string]: CborValue } = { bbox: bboxToCbor(bbox), baseHash };
	if (landmarks) body.landmarks = landmarks;
	body.epoch = epoch;
	body.pixels = pixels;
	return cborEncode(body);
}

function encodeIntersectionBody(
	bbox: BoundingBox,
	epochs: number[],
	pixels: Uint8Array,
	baseHash: Uint8Array
): Uint8Array {
	return cborEncode({ bbox: bboxToCbor(bbox), epochs, pixels, baseHash });
}

async function sealRegion(region: BbpLowLevelRegionInput, baseHash: Uint8Array): Promise<CborEntity> {
	const plaintext = encodeBodyLowLevel(region.bbox, region.epoch, region.pixels, baseHash, region.landmarks);
	// Seal the DEK to the tagged group's epoch key AND — when supplied — the
	// uploader's own account key (the second wrap, §8). The wrap order is fixed:
	// wraps[0] = group, wraps[1] = uploader. A viewer attempts each anonymous wrap; the
	// AEAD tag decides which one is theirs, so either key alone opens the region.
	const recipients = region.uploaderPublicKey
		? [region.recipientPublicKey, region.uploaderPublicKey]
		: [region.recipientPublicKey];
	try {
		const sealed = await encrypt(plaintext, recipients);
		return { kind: 'region', body: sealed.ciphertext, wraps: sealed.wrappedKeys };
	} finally {
		plaintext.fill(0);
	}
}

async function sealIntersection(inter: BbpIntersectionInput, baseHash: Uint8Array): Promise<CborEntity> {
	if (inter.recipients.length < 2) {
		throw new Error('A BBP intersection requires at least two recipients');
	}
	const plaintext = encodeIntersectionBody(
		inter.bbox,
		inter.recipients.map(({ epoch }) => epoch),
		inter.pixels,
		baseHash
	);
	const shares = await splitKey(inter.recipients.length);
	const K = combineKey(shares);
	try {
		const body = await encryptWithContentKey(plaintext, K);
		const wraps = await Promise.all(
			shares.map((share, index) => encrypt(share, inter.recipients[index].publicKey))
		);
		return { kind: 'intersection', body, wraps };
	} finally {
		plaintext.fill(0);
		K.fill(0);
		for (const share of shares) share.fill(0);
	}
}

/**
 * Fisher–Yates shuffle using the platform CSPRNG (`crypto.getRandomValues`),
 * never `Math.random`. format.md §4: entity order carries no meaning and must
 * not correlate with anything.
 */
function shuffleInPlace<T>(items: T[]): void {
	const rand = new Uint32Array(1);
	for (let i = items.length - 1; i > 0; i--) {
		crypto.getRandomValues(rand);
		const j = rand[0] % (i + 1);
		const tmp = items[i];
		items[i] = items[j];
		items[j] = tmp;
	}
}

function validateBoundingBox(bbox: BoundingBox): void {
	if (
		![bbox.x, bbox.y, bbox.width, bbox.height].every(Number.isFinite) ||
		bbox.x < 0 || bbox.y < 0 || bbox.width <= 0 || bbox.height <= 0 ||
		bbox.x + bbox.width > 1 || bbox.y + bbox.height > 1
	) throw new RangeError('BBP bounding box must fit within the normalised image bounds');
}

function validateEpoch(epoch: number): void {
	if (!Number.isSafeInteger(epoch) || epoch < 0) {
		throw new RangeError('BBP epoch must be a non-negative safe integer');
	}
}

function validatePublicKey(key: Uint8Array): void {
	if (key.length !== XWING_PUBLIC_KEY_BYTES) {
		throw new RangeError(`BBP X-Wing public keys must be exactly ${XWING_PUBLIC_KEY_BYTES} bytes`);
	}
}

function validateEncodeInput(input: BbpLowLevelEncodeInput): void {
	if (input.base.length > BBP_LIMITS.containerBytes) throw new RangeError('BBP base exceeds the byte limit');
	if (input.regions.length + input.intersections.length > BBP_LIMITS.entities) {
		throw new RangeError('BBP authoring exceeds the entity limit');
	}
	for (const region of input.regions) {
		validateBoundingBox(region.bbox);
		validateEpoch(region.epoch);
		validatePublicKey(region.recipientPublicKey);
		if (region.uploaderPublicKey) validatePublicKey(region.uploaderPublicKey);
		if (region.pixels.length > BBP_LIMITS.entityPixelBytes) {
			throw new RangeError('BBP region pixels exceed the byte limit');
		}
	}
	for (const intersection of input.intersections) {
		validateBoundingBox(intersection.bbox);
		if (intersection.recipients.length < 2 || intersection.recipients.length > BBP_LIMITS.wrapsPerEntity) {
			throw new RangeError('BBP intersections require between 2 and 16 recipients');
		}
		for (const recipient of intersection.recipients) {
			validateEpoch(recipient.epoch);
			validatePublicKey(recipient.publicKey);
		}
		if (intersection.pixels.length > BBP_LIMITS.entityPixelBytes) {
			throw new RangeError('BBP intersection pixels exceed the byte limit');
		}
	}
}

function validateAggregateEncodeInput(input: BbpLowLevelEncodeInput, baseBytes: number): void {
	let metadataBytes = PAYLOAD_ENCODING_OVERHEAD_BYTES;
	for (const region of input.regions) {
		const wrapCount = region.uploaderPublicKey ? 2 : 1;
		metadataBytes += region.pixels.length + (region.landmarks?.length ?? 0) +
			CONTENT_ENCRYPTION_OVERHEAD_BYTES + wrapCount * BBP_LIMITS.wrapBytes + ENTITY_ENCODING_OVERHEAD_BYTES;
	}
	for (const intersection of input.intersections) {
		metadataBytes += intersection.pixels.length + CONTENT_ENCRYPTION_OVERHEAD_BYTES +
			intersection.recipients.length * BBP_LIMITS.wrapBytes + ENTITY_ENCODING_OVERHEAD_BYTES;
	}
	if (metadataBytes > BBP_LIMITS.metadataBytes || baseBytes + metadataBytes > BBP_LIMITS.containerBytes) {
		throw new RangeError('BBP authoring exceeds the aggregate byte limit');
	}
}

function validateLowLevelVersion(version: number): void {
	if (!Number.isSafeInteger(version) || version < 0) {
		throw new RangeError('Low-level BBP version must be a non-negative safe integer');
	}
}

async function encode(input: BbpLowLevelEncodeInput, version: number): Promise<Uint8Array> {
	validateEncodeInput(input);
	const base = normaliseBbpBase(input.base);
	validateAggregateEncodeInput(input, base.length);
	const baseHash = await sha256Bytes(base);
	try {
		const entities: CborEntity[] = [];
		for (const region of input.regions) entities.push(await sealRegion(region, baseHash));
		for (const intersection of input.intersections) {
			entities.push(await sealIntersection(intersection, baseHash));
		}

		shuffleInPlace(entities);

		const payload: CborValue = {
			v: version,
			entities: entities.map((e) => ({ kind: e.kind, body: e.body, wraps: e.wraps }))
		};

		const container = embedBbpPayload(base, cborEncode(payload));
		if (container.length > BBP_LIMITS.containerBytes) throw new RangeError('BBP container exceeds the byte limit');
		return container;
	} finally {
		baseHash.fill(0);
	}
}

/** Encode a conforming BBP v1 container. */
export async function bbpEncode(input: BbpEncodeInput): Promise<Uint8Array> {
	if (input.regions.some((region) => !region.uploaderPublicKey)) {
		throw new RangeError('Conforming BBP regions require an uploader public key');
	}
	return encode(input, BBP_VERSION);
}

/** Encode an explicit wire version for interoperability and negative fixtures. */
export async function bbpEncodeLowLevel(input: BbpLowLevelEncodeInput): Promise<Uint8Array> {
	const version = input.version ?? BBP_VERSION;
	validateLowLevelVersion(version);
	return encode(input, version);
}

/**
 * Encode a BBP container AND emit the aligned per-entity ACL map (the publish +
 * serve model). Reuses `sealRegion` / `sealIntersection` / the CSPRNG shuffle
 * verbatim, but shuffles the entity AND its ACL descriptor together so each
 * emitted {@link EntityAcl} `index` points at that entity's slot in the
 * container payload's `entities` array. A caller may persist the returned ACL
 * entries alongside the container and omit unauthorized boxes before serving it.
 */
async function encodeContainer(
	input: BbpContainerEncodeInput,
	version: number
): Promise<BbpEncodeContainerResult> {
	validateEncodeInput(input);
	const base = normaliseBbpBase(input.base);
	const baseHash = await sha256Bytes(base);
	try {
	type AclDraft =
		| { kind: 'region'; groupId: string; epochGeneration: number }
		| { kind: 'intersection'; groups: { groupId: string; epochGeneration: number }[] };
	type Pair = { entity: CborEntity; acl: AclDraft };
	const pairs: Pair[] = [
		...(await Promise.all(
			input.regions.map(async (region): Promise<Pair> => ({
					entity: await sealRegion(region, baseHash),
				acl: { kind: 'region', groupId: region.groupId, epochGeneration: region.epoch }
			}))
		)),
		...(await Promise.all(
			input.intersections.map(async (ix): Promise<Pair> => ({
					entity: await sealIntersection(ix, baseHash),
				acl: {
					kind: 'intersection',
					groups: ix.recipients.map(({ groupId, epoch }) => ({
						groupId,
						epochGeneration: epoch
					}))
				}
			}))
		))
	];

	shuffleInPlace(pairs);

	const payload: CborValue = {
		v: version,
		entities: pairs.map((p) => ({ kind: p.entity.kind, body: p.entity.body, wraps: p.entity.wraps }))
	};
	const entityAcls: EntityAcl[] = pairs.map((p, index) => ({ ...p.acl, index }) as EntityAcl);
	const container = embedBbpPayload(base, cborEncode(payload));
	if (container.length > BBP_LIMITS.containerBytes) throw new RangeError('BBP container exceeds the byte limit');
	return { container, entityAcls };
	} finally {
		baseHash.fill(0);
	}
}

/** Encode a conforming BBP v1 container and its aligned ACL map. */
export async function bbpEncodeContainer(
	input: BbpContainerEncodeInput
): Promise<BbpEncodeContainerResult> {
	return encodeContainer(input, BBP_VERSION);
}

/** Encode an explicit wire version and ACL map for interoperability fixtures. */
export async function bbpEncodeContainerLowLevel(
	input: BbpLowLevelContainerEncodeInput
): Promise<BbpEncodeContainerResult> {
	validateLowLevelVersion(input.version);
	return encodeContainer(input, input.version);
}
