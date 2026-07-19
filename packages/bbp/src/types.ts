/**
 * BBP (BrightBlur Protocol) container — shared types.
 *
 * This module defines the BBP container format types (encoder + decoder +
 * round-trip). It reuses the existing `@brightblur/crypto` envelopes verbatim —
 * it does NOT touch the hybrid combiner, the X-Wing/GMP swap, or the anonymous
 * trial-decrypt *wrap* transforms (later slices with their own audit). The second
 * (uploader) wrap per region IS wired here: every published region seals its DEK to
 * both the group key and the uploader's account key (§8, `uploaderPublicKey`).
 *
 * What this slice delivers (format.md §3-6, §9; implementation.md §4.1-4.2, §5):
 *
 * 1. **Packaging** — the separate blobs (base + N region slices + M intersections)
 *    collapse into ONE self-describing container: a CBOR payload embedded in a
 *    JUMBF box inside a WebP carrier, alongside the plaintext redacted base.
 * 2. **Opacity** — each entity's bounding box moves INSIDE its encrypted body.
 *    A ruler on the base still measures geometry, but geometry is no longer a
 *    plaintext label attached to a box (format.md §5, Invariant 2 partial).
 *
 * Everything here is CLIENT-side: the encoder runs in the browser at publish,
 * the decoder in the browser at view. The server only ever stores/serves opaque
 * container bytes — there is no workerd concern for the codec itself.
 */

export type BoundingBox = { x: number; y: number; width: number; height: number };

/** Current BBP payload format version (`Payload.v`, format.md §4). */
export const BBP_VERSION = 1;

/** Entity kinds, per format.md §5. `kind` is a plaintext outer field. */
export type EntityKind = 'region' | 'intersection';

/**
 * A single protected region to seal into a `region` entity.
 *
 * `pixels` is the encoded crop of the original region. The bounding box, optional landmarks and
 * epoch are sealed ALONGSIDE the pixels inside the AEAD body (the opacity change).
 *
 * `recipientPublicKey` is the tagged person-group's epoch public key — the FIRST
 * wrap. `uploaderPublicKey`, when present, is the uploader's own account key — the
 * SECOND (uploader) wrap (format.md §8), so the uploader keeps access to their own
 * uploads without ever holding the group key. A region sealed with both keys carries
 * exactly two wraps `[group, uploader]`, a constant count that leaks no audience
 * size. `bbpEncodeContainer` (the publish path) always supplies it — see
 * {@link BbpContainerRegionInput}, where it is required; the bare `bbpEncode` overload
 * leaves it optional so single-wrap fixtures still round-trip.
 */
export interface BbpRegionInput {
	bbox: BoundingBox;
	/** Opaque detector-landmark bytes, sealed inside the body. Optional. */
	landmarks?: Uint8Array;
	/** Group epoch generation, carried inside the body (informational). */
	epoch: number;
	/** Encoded region-crop image bytes. */
	pixels: Uint8Array;
	/** The tagged person-group's composite public key (the first wrap). */
	recipientPublicKey: Uint8Array;
	/**
	 * The uploader's own account composite public key — the SECOND wrap (§8).
	 * When present, the region DEK is additionally wrapped to it, so the uploader
	 * can open the region via their account key even without the group key. Optional
	 * here; REQUIRED on {@link BbpContainerRegionInput} (every published region carries
	 * both wraps).
	 */
	uploaderPublicKey?: Uint8Array;
}

/**
 * An overlap region to seal into an `intersection` entity.
 *
 * Uses BBP's N-party split-key construction (format.md §5): the body's content
 * key is the XOR of every independently random share. Each recipient receives
 * one wrapped share, and every share is required to open the intersection.
 */
export interface BbpIntersectionRecipient {
	/** Composite public key that receives this recipient's share. */
	publicKey: Uint8Array;
	/** Group epoch generation, sealed into the intersection body. */
	epoch: number;
}

export interface BbpIntersectionInput {
	bbox: BoundingBox;
	/** Encoded overlap-crop image bytes. */
	pixels: Uint8Array;
	/** Two or more recipients. Array order defines wrap and epoch order. */
	recipients: BbpIntersectionRecipient[];
}

/** Input to {@link bbpEncode}. */
export interface BbpEncodeInput {
	/** The redacted base image bytes (plaintext WebP), from `renderBaseImage`. */
	base: Uint8Array;
	regions: BbpRegionInput[];
	intersections: BbpIntersectionInput[];
}

/** Explicitly low-level encoder input for interoperability and negative fixtures. */
export interface BbpLowLevelEncodeInput extends BbpEncodeInput {
	/** Payload version written verbatim. Normal authoring MUST use {@link bbpEncode}. */
	version: number;
}

/**
 * Per-entity ACL descriptor emitted by {@link bbpEncodeContainer}, ALIGNED by
 * `index` to the entity's position in the container payload's `entities` array.
 * Uploaded alongside the container so the SERVER can box-omit per viewer by
 * person-group membership — it stores one row per entity keyed on the ACL fields
 * and never has to decrypt anything.
 */
export type EntityAcl =
	| { kind: 'region'; index: number; groupId: string; epochGeneration: number }
	| {
			kind: 'intersection';
			index: number;
			groups: { groupId: string; epochGeneration: number }[];
	  };

/** A region to seal into a container, carrying the fields needed to authorise it.
 *  `epoch` (from {@link BbpRegionInput}) doubles as the group's epoch generation.
 *  `uploaderPublicKey` is REQUIRED here — every PUBLISHED region carries both the group
 *  and the uploader wrap (§8), so the count is constant across the publish path. */
export interface BbpContainerRegionInput extends BbpRegionInput {
	groupId: string;
	uploaderPublicKey: Uint8Array;
}

export interface BbpContainerIntersectionRecipient extends BbpIntersectionRecipient {
	groupId: string;
}

/** An intersection to seal, carrying every recipient group's ACL fields. */
export interface BbpContainerIntersectionInput extends Omit<BbpIntersectionInput, 'recipients'> {
	recipients: BbpContainerIntersectionRecipient[];
}

/** Input to {@link bbpEncodeContainer}. */
export interface BbpContainerEncodeInput {
	base: Uint8Array;
	regions: BbpContainerRegionInput[];
	intersections: BbpContainerIntersectionInput[];
}

/** Low-level ACL-producing encoder input with an explicit wire version. */
export interface BbpLowLevelContainerEncodeInput extends BbpContainerEncodeInput {
	version: number;
}

/** Result of {@link bbpEncodeContainer}: the container bytes plus the ACL map. */
export interface BbpEncodeContainerResult {
	container: Uint8Array;
	entityAcls: EntityAcl[];
}

interface DecodedEntityBase {
	bbox: BoundingBox;
	pixels: Uint8Array;
}

export interface DecodedRegion extends DecodedEntityBase {
	kind: 'region';
	landmarks?: Uint8Array;
	epoch: number;
}

export interface DecodedIntersection extends DecodedEntityBase {
	kind: 'intersection';
	epochs: number[];
}

/** A decrypted region or N-party intersection. */
export type DecodedEntity = DecodedRegion | DecodedIntersection;

/** Result of a successful {@link bbpDecode} over a BBP container. */
export interface BbpDecodeResult {
	format: 'bbp';
	version: number;
	/** Total encrypted entities present, including entities the supplied keys could not open. */
	entityCount: number;
	/** The plaintext base image bytes (the JUMBF box stripped back out). */
	baseImageBytes: Uint8Array;
	/** Regions the viewer's keys could open. Un-openable regions are omitted. */
	regions: DecodedRegion[];
	/** Intersections the viewer's keys could open (needs every recipient share). */
	intersections: DecodedIntersection[];
}
