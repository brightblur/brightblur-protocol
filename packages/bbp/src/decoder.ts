import { combineKey, decrypt, decryptWithContentKey, sha256Bytes } from '@brightblur/crypto';
import { cborDecode, type CborValue } from './cbor';
import { extractBbpPayload, stripBbpPayload } from './container';
import type {
	BbpDecodeResult,
	BoundingBox,
	DecodedIntersection,
	DecodedRegion,
	EntityKind
} from './types';
import { BBP_VERSION } from './types';
import { BbpDecodeError, BbpStructureError } from './errors';
import { BBP_LIMITS } from './limits';

class UnwrapBudget {
	private remaining = BBP_LIMITS.unwrapAttempts;

	consume(): void {
		if (this.remaining-- <= 0) {
			throw new BbpStructureError('container exceeds the unwrap-attempt limit');
		}
	}
}

function asMap(v: CborValue): { [k: string]: CborValue } {
	if (typeof v !== 'object' || v === null || v instanceof Uint8Array || Array.isArray(v)) {
		throw new BbpStructureError('expected a CBOR map');
	}
	return v;
}
function asArray(v: CborValue): CborValue[] {
	if (!Array.isArray(v)) throw new BbpStructureError('expected a CBOR array');
	return v;
}
function asBytes(v: CborValue): Uint8Array {
	if (!(v instanceof Uint8Array)) throw new BbpStructureError('expected a CBOR byte string');
	return v;
}
function asNumber(v: CborValue): number {
	if (typeof v !== 'number' || !Number.isFinite(v))
		throw new BbpStructureError('expected a finite CBOR number');
	return v;
}
function asString(v: CborValue): string {
	if (typeof v !== 'string') throw new BbpStructureError('expected a CBOR text string');
	return v;
}

function asEpoch(v: CborValue): number {
	const epoch = asNumber(v);
	if (!Number.isSafeInteger(epoch) || epoch < 0) {
		throw new BbpStructureError('entity epoch must be a non-negative safe integer');
	}
	return epoch;
}

function asBaseHash(v: CborValue): Uint8Array {
	const hash = asBytes(v);
	if (hash.length !== 32) {
		throw new BbpStructureError('entity safe-base hash must be exactly 32 bytes');
	}
	return hash;
}

function asPixels(v: CborValue): Uint8Array {
	const pixels = asBytes(v);
	if (pixels.length > BBP_LIMITS.entityPixelBytes) {
		throw new BbpStructureError('entity pixel payload exceeds the byte limit');
	}
	return pixels;
}

function decodeBoundingBox(v: CborValue): BoundingBox {
	const bb = asMap(v);
	const bbox: BoundingBox = {
		x: asNumber(bb.x),
		y: asNumber(bb.y),
		width: asNumber(bb.width),
		height: asNumber(bb.height)
	};
	if (
		bbox.x < 0 || bbox.y < 0 || bbox.width <= 0 || bbox.height <= 0 ||
		bbox.x + bbox.width > 1 || bbox.y + bbox.height > 1
	) {
		throw new BbpStructureError('entity bounding box must fit within the normalised image bounds');
	}
	return bbox;
}

/** Decode the encrypted entity body; geometry never exists outside this plaintext. */
export function decodeBodyLowLevel(bytes: Uint8Array): {
	bbox: BoundingBox;
	epoch: number;
	pixels: Uint8Array;
	landmarks?: Uint8Array;
	baseHash: Uint8Array;
} {
	const m = asMap(cborDecode(bytes));
	const result: { bbox: BoundingBox; epoch: number; pixels: Uint8Array; landmarks?: Uint8Array; baseHash: Uint8Array } = {
		bbox: decodeBoundingBox(m.bbox),
		epoch: asEpoch(m.epoch),
		pixels: asPixels(m.pixels),
		baseHash: asBaseHash(m.baseHash)
	};
	if (m.landmarks !== undefined) result.landmarks = asBytes(m.landmarks);
	return result;
}

function decodeIntersectionBody(
	bytes: Uint8Array,
	expectedArity: number
): Omit<DecodedIntersection, 'kind'> & { baseHash: Uint8Array } {
	const m = asMap(cborDecode(bytes));
	const epochs = asArray(m.epochs).map(asEpoch);
	if (epochs.length < 2 || epochs.length !== expectedArity) {
		throw new BbpStructureError('intersection epoch count must match its wraps');
	}
	return {
		bbox: decodeBoundingBox(m.bbox),
		epochs,
		pixels: asPixels(m.pixels),
		baseHash: asBaseHash(m.baseHash)
	};
}

function assertBaseHash(actual: Uint8Array, expected: Uint8Array): void {
	if (actual.length !== expected.length || actual.some((byte, index) => byte !== expected[index])) {
		throw new BbpStructureError('encrypted entity safe base hash does not match its carrier');
	}
}

async function trialUnwrap(
	wrap: Uint8Array,
	keys: readonly Uint8Array[],
	budget: UnwrapBudget
): Promise<Uint8Array | null> {
	for (const key of keys) {
		budget.consume();
		try {
			return await decrypt(wrap, key);
		} catch {
			// The AEAD tag is the only recipient test.
		}
	}
	return null;
}

async function openRegion(
	body: Uint8Array,
	wraps: readonly Uint8Array[],
	keys: readonly Uint8Array[],
	budget: UnwrapBudget
): Promise<Uint8Array | null> {
	for (const wrap of wraps) {
		for (const key of keys) {
			budget.consume();
			try {
				return await decrypt(body, wrap, key);
			} catch {
				// Not this recipient.
			}
		}
	}
	return null;
}

async function openIntersection(
	body: Uint8Array,
	wraps: readonly Uint8Array[],
	keys: readonly Uint8Array[],
	budget: UnwrapBudget
): Promise<Uint8Array | null> {
	if (wraps.length < 2) return null;
	const shares: Uint8Array[] = [];
	let key: Uint8Array | undefined;
	try {
		for (const wrap of wraps) {
			const share = await trialUnwrap(wrap, keys, budget);
			if (!share) return null;
			shares.push(share);
		}
		key = combineKey(shares);
		return await decryptWithContentKey(body, key);
	} finally {
		key?.fill(0);
		for (const share of shares) share.fill(0);
	}
}

export function isBbpContainer(bytes: Uint8Array): boolean {
	return extractBbpPayload(bytes) !== null;
}

/** Decode one server-assembled, viewer-specific BBP container. */
async function decodeContainer(
	container: Uint8Array,
	candidatePrivateKeys: readonly Uint8Array[]
): Promise<BbpDecodeResult> {
	const cbor = extractBbpPayload(container);
	if (!cbor) throw new BbpStructureError('not a BBP container (no JUMBF box)');
	const payload = asMap(cborDecode(cbor));
	const version = asNumber(payload.v);
	if (!Number.isSafeInteger(version) || version !== BBP_VERSION) {
		throw new BbpStructureError(`unsupported payload version ${String(version)}`);
	}
	const rawEntities = asArray(payload.entities);
	if (rawEntities.length > BBP_LIMITS.entities) {
		throw new BbpStructureError('container exceeds the entity limit');
	}
	if (candidatePrivateKeys.length > BBP_LIMITS.candidatePrivateKeys) {
		throw new BbpStructureError('container decode exceeds the candidate private-key limit');
	}
	for (const key of candidatePrivateKeys) {
		if (key.length !== 32) throw new BbpStructureError('candidate private keys must be exactly 32 bytes');
	}
	const budget = new UnwrapBudget();
	const baseImageBytes = stripBbpPayload(container);
	const baseHash = await sha256Bytes(baseImageBytes);
	const regions: DecodedRegion[] = [];
	const intersections: DecodedIntersection[] = [];
	for (const raw of rawEntities) {
		const entity = asMap(raw);
		const kind = asString(entity.kind) as EntityKind;
		if (kind !== 'region' && kind !== 'intersection') {
			throw new BbpStructureError(`unsupported entity kind ${kind}`);
		}
		const body = asBytes(entity.body);
		const wraps = asArray(entity.wraps).map(asBytes);
		if (wraps.length > BBP_LIMITS.wrapsPerEntity) {
			throw new BbpStructureError('entity exceeds the wrap limit');
		}
		for (const wrap of wraps) {
			if (wrap.length !== BBP_LIMITS.wrapBytes) {
				throw new BbpStructureError(`recipient wrap must be exactly ${BBP_LIMITS.wrapBytes} bytes`);
			}
			if (wrap[0] !== 0x01) {
				throw new BbpStructureError('recipient wrap uses an unsupported envelope version');
			}
		}
		if (kind === 'region') {
			if (wraps.length < 1) throw new BbpStructureError('region must contain at least one wrap');
			const plaintext = await openRegion(body, wraps, candidatePrivateKeys, budget);
			if (plaintext) {
				try {
					const decoded = decodeBodyLowLevel(plaintext);
					assertBaseHash(decoded.baseHash, baseHash);
					const { baseHash: _baseHash, ...region } = decoded;
					regions.push({ kind, ...region });
				} finally {
					plaintext.fill(0);
				}
			}
		} else if (kind === 'intersection') {
			if (wraps.length < 2) throw new BbpStructureError('intersection must contain at least two wraps');
			const plaintext = await openIntersection(body, wraps, candidatePrivateKeys, budget);
			if (plaintext) {
				try {
					const decoded = decodeIntersectionBody(plaintext, wraps.length);
					assertBaseHash(decoded.baseHash, baseHash);
					const { baseHash: _baseHash, ...intersection } = decoded;
					intersections.push({ kind, ...intersection });
				} finally {
					plaintext.fill(0);
				}
			}
		}
	}
	return {
		format: 'bbp',
		version,
		entityCount: rawEntities.length,
		baseImageBytes,
		regions,
		intersections
	};
}

/** Decode failures from CBOR, schema validation, or malformed crypto material share one family. */
export async function bbpDecode(
	container: Uint8Array,
	candidatePrivateKeys: readonly Uint8Array[]
): Promise<BbpDecodeResult> {
	try {
		return await decodeContainer(container, candidatePrivateKeys);
	} catch (error) {
		if (error instanceof BbpDecodeError) throw error;
		throw new BbpStructureError('container decode failed', { cause: error });
	}
}
