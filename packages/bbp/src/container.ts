/**
 * BBP container binding: a JUMBF box carried in WebP, JPEG, PNG, or HEIF.
 *
 * format.md §3: "the payload is carried in a JUMBF box (ISO/IEC 19566-5 — the
 * mechanism C2PA uses), which is format-agnostic: the same superbox rides in a
 * JPEG APP11, a PNG chunk, or a HEIF box. Standard decoders ignore it."
 * Invariant 1 (safe by default) holds by construction: a standard WebP decoder
 * reads the image chunk and ignores the unknown ancillary `JUMB` chunk, so it
 * renders the redacted base and nothing else.
 *
 * Each carrier has a small binding adapter. WebP uses an ancillary `JUMB` RIFF
 * chunk, JPEG uses framed APP11 segments, PNG uses a private ancillary chunk,
 * and HEIF uses a top-level UUID box. `stripBbpPayload` removes only the BBP
 * binding and leaves the safe base image intact.
 *
 * The JUMBF superbox is:
 *   jumb (superbox)
 *     jumd (description box)  — UUID(16) ‖ toggles(1) ‖ label('brightblur.bbp'\0)
 *     cbor (content box)      — the CBOR payload bytes (format.md §4)
 *
 * The description-box UUID identifies the box as BBP; the discriminator keys on
 * it, so an unrelated `JUMB` box (or a base with none) reads as legacy. The UUID
 * is fixed for BBP v1.
 *
 * Simple VP8/VP8L files are promoted to extended WebP before `JUMB` is added.
 * The generated VP8X header preserves the canvas dimensions and the VP8L
 * transparency feature bit, while an existing VP8X header is retained verbatim.
 */

import { BbpContainerDecodeError } from './errors';
import { BBP_LIMITS } from './limits';

const enc = new TextEncoder();

/**
 * Fixed BBP v1 JUMBF content-type UUID (16 bytes). The constant makes the
 * dual-format discriminator stable across independent implementations.
 * Bytes spell "BrightBlurBBP-v1" is NOT required — this is an opaque identifier.
 */
const BBP_JUMBF_UUID = new Uint8Array([
	0x62, 0x62, 0x70, 0x2d, 0x42, 0x42, 0x50, 0x31, 0x9c, 0x1d, 0x4e, 0x7a, 0xa5, 0x33, 0x00, 0x01
]);

const JUMB_FOURCC = 'JUMB';
const BBP_LABEL = 'brightblur.bbp';
const MAX_CONTAINER_BYTES = BBP_LIMITS.containerBytes;

// ── little-/big-endian helpers ──────────────────────────────────────────────

function ensureFixedWidth(bytes: Uint8Array, offset: number, width: number): void {
	if (offset < 0 || width < 0 || offset > bytes.length - width) {
		throw new BbpContainerDecodeError('unexpected end of fixed-width field', 'TRUNCATED');
	}
}

function u32be(bytes: Uint8Array, o: number): number {
	ensureFixedWidth(bytes, o, 4);
	return bytes[o] * 0x1000000 + ((bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]);
}

function u32le(bytes: Uint8Array, o: number): number {
	ensureFixedWidth(bytes, o, 4);
	return (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)) + bytes[o + 3] * 0x1000000;
}

function putU32le(out: Uint8Array, o: number, v: number): void {
	out[o] = v & 0xff;
	out[o + 1] = (v >>> 8) & 0xff;
	out[o + 2] = (v >>> 16) & 0xff;
	out[o + 3] = Math.floor(v / 0x1000000) & 0xff;
}

function putU24le(out: Uint8Array, offset: number, value: number): void {
	out[offset] = value & 0xff;
	out[offset + 1] = (value >>> 8) & 0xff;
	out[offset + 2] = (value >>> 16) & 0xff;
}

function fourCC(bytes: Uint8Array, o: number): string {
	ensureFixedWidth(bytes, o, 4);
	return String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
}

function concat(parts: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const p of parts) total += p.length;
	const out = new Uint8Array(total);
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.length;
	}
	return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

// ── RIFF parsing / rebuilding ───────────────────────────────────────────────

interface ParsedChunk {
	fourCC: string;
	payloadStart: number;
	payloadLen: number;
}

/** A RIFF chunk ready to serialise. `Uint8Array` here is buffer-agnostic, so a
 *  `.slice()` result and a freshly-allocated array both assign cleanly. */
interface WebpChunk {
	fourCC: string;
	payload: Uint8Array;
}

/** Parse a RIFF/WebP carrier into its chunks. Returns null if not RIFF/WebP. */
function parseRiff(bytes: Uint8Array): ParsedChunk[] | null {
	if (bytes.length < 12 || bytes.length > MAX_CONTAINER_BYTES) return null;
	if (fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WEBP') return null;
	const bodyEnd = 8 + u32le(bytes, 4);
	if (bodyEnd !== bytes.length) return null;
	const chunks: ParsedChunk[] = [];
	let off = 12;
	while (off + 8 <= bodyEnd) {
		const cc = fourCC(bytes, off);
		const payloadLen = u32le(bytes, off + 4);
		const payloadStart = off + 8;
		if (payloadStart + payloadLen > bodyEnd) return null;
		chunks.push({ fourCC: cc, payloadStart, payloadLen });
		off = payloadStart + payloadLen + (payloadLen & 1); // chunks pad to even
	}
	return off === bodyEnd ? chunks : null;
}

function riffChunkBytes(cc: string, payload: Uint8Array): Uint8Array {
	const pad = payload.length & 1;
	const out = new Uint8Array(8 + payload.length + pad);
	out.set(enc.encode(cc), 0);
	putU32le(out, 4, payload.length);
	out.set(payload, 8);
	return out;
}

function buildWebp(chunks: WebpChunk[]): Uint8Array {
	const chunkBufs = chunks.map((c) => riffChunkBytes(c.fourCC, c.payload));
	let bodyLen = 4; // 'WEBP'
	for (const b of chunkBufs) bodyLen += b.length;
	const out = new Uint8Array(8 + bodyLen);
	out.set(enc.encode('RIFF'), 0);
	putU32le(out, 4, bodyLen);
	out.set(enc.encode('WEBP'), 8);
	let off = 12;
	for (const b of chunkBufs) {
		out.set(b, off);
		off += b.length;
	}
	return out;
}

function simpleWebpCanvas(chunk: WebpChunk): { width: number; height: number; hasAlpha: boolean } | null {
	const bytes = chunk.payload;
	if (chunk.fourCC === 'VP8 ' && bytes.length >= 10 && bytes[3] === 0x9d && bytes[4] === 0x01 && bytes[5] === 0x2a) {
		return {
			width: (bytes[6] | (bytes[7] << 8)) & 0x3fff,
			height: (bytes[8] | (bytes[9] << 8)) & 0x3fff,
			hasAlpha: false
		};
	}
	if (chunk.fourCC === 'VP8L' && bytes.length >= 5 && bytes[0] === 0x2f) {
		return {
			width: 1 + bytes[1] + ((bytes[2] & 0x3f) << 8),
			height: 1 + (bytes[2] >> 6) + (bytes[3] << 2) + ((bytes[4] & 0x0f) << 10),
			hasAlpha: (bytes[4] & 0x10) !== 0
		};
	}
	return null;
}

function promoteWebp(chunks: WebpChunk[]): WebpChunk[] {
	if (chunks.some((chunk) => chunk.fourCC === 'VP8X')) return chunks;
	const image = chunks.find((chunk) => chunk.fourCC === 'VP8 ' || chunk.fourCC === 'VP8L');
	const canvas = image ? simpleWebpCanvas(image) : null;
	if (!canvas || canvas.width < 1 || canvas.height < 1) {
		throw new Error('BBP: simple WebP has an invalid image header');
	}
	const payload = new Uint8Array(10);
	if (canvas.hasAlpha) payload[0] = 0x10;
	putU24le(payload, 4, canvas.width - 1);
	putU24le(payload, 7, canvas.height - 1);
	return [{ fourCC: 'VP8X', payload }, ...chunks];
}

// ── JUMBF box build / parse ─────────────────────────────────────────────────

/** Build one JUMBF box: `<u32 LBox BE> <TBox(4)> <content>`. */
function jumbfBox(type: string, content: Uint8Array): Uint8Array {
	const lbox = 8 + content.length;
	const out = new Uint8Array(lbox);
	out[0] = (lbox >>> 24) & 0xff;
	out[1] = (lbox >>> 16) & 0xff;
	out[2] = (lbox >>> 8) & 0xff;
	out[3] = lbox & 0xff;
	out.set(enc.encode(type), 4);
	out.set(content, 8);
	return out;
}

function buildJumbfSuperbox(cbor: Uint8Array): Uint8Array {
	// jumd toggles: bit0 (0x01) = requestable, bit1 (0x02) = label present.
	const toggles = 0x03;
	const label = enc.encode(BBP_LABEL);
	const jumdContent = concat([BBP_JUMBF_UUID, Uint8Array.of(toggles), label, Uint8Array.of(0x00)]);
	const jumd = jumbfBox('jumd', jumdContent);
	const content = jumbfBox('cbor', cbor);
	return jumbfBox('jumb', concat([jumd, content]));
}

interface ParsedBox {
	type: string;
	content: Uint8Array;
	end: number;
}

function parseBox(bytes: Uint8Array, off: number): ParsedBox | null {
	if (off + 8 > bytes.length) return null;
	const lbox = u32be(bytes, off);
	if (lbox < 8 || off + lbox > bytes.length) return null;
	return {
		type: fourCC(bytes, off + 4),
		content: bytes.slice(off + 8, off + lbox),
		end: off + lbox
	};
}

/** From a `jumb` superbox, return the CBOR content iff the box is a BBP box. */
function cborFromSuperbox(superbox: Uint8Array): Uint8Array | null {
	const top = parseBox(superbox, 0);
	if (!top || top.type !== 'jumb') return null;
	let uuidOk = false;
	let cbor: Uint8Array | null = null;
	let off = 0;
	while (off + 8 <= top.content.length) {
		const box = parseBox(top.content, off);
		if (!box) break;
		if (box.type === 'jumd') {
			uuidOk = box.content.length >= 16 && bytesEqual(box.content.slice(0, 16), BBP_JUMBF_UUID);
		} else if (box.type === 'cbor') {
			cbor = box.content;
		}
		off = box.end;
	}
	return uuidOk ? cbor : null;
}

// ── Carrier adapters ───────────────────────────────────────────────────────

export type BbpCarrier = 'webp' | 'jpeg' | 'png' | 'heif';

function u16be(bytes: Uint8Array, offset: number): number {
	ensureFixedWidth(bytes, offset, 2);
	return (bytes[offset] << 8) | bytes[offset + 1];
}

function putU16be(out: Uint8Array, offset: number, value: number): void {
	out[offset] = (value >>> 8) & 0xff;
	out[offset + 1] = value & 0xff;
}

function putU32be(out: Uint8Array, offset: number, value: number): void {
	out[offset] = (value >>> 24) & 0xff;
	out[offset + 1] = (value >>> 16) & 0xff;
	out[offset + 2] = (value >>> 8) & 0xff;
	out[offset + 3] = value & 0xff;
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BBP_CHUNK = 'bBPj';

interface PngChunk {
	type: string;
	start: number;
	dataStart: number;
	dataEnd: number;
	end: number;
}

function parsePng(bytes: Uint8Array): PngChunk[] | null {
	if (
		bytes.length < PNG_SIGNATURE.length || bytes.length > MAX_CONTAINER_BYTES ||
		!bytesEqual(bytes.slice(0, 8), PNG_SIGNATURE)
	) return null;
	const chunks: PngChunk[] = [];
	let offset = PNG_SIGNATURE.length;
	let sawEnd = false;
	while (offset + 12 <= bytes.length) {
		const length = u32be(bytes, offset);
		const dataStart = offset + 8;
		const dataEnd = dataStart + length;
		const end = dataEnd + 4;
		if (length > MAX_CONTAINER_BYTES || dataEnd > bytes.length - 4 || end > bytes.length) return null;
		if (u32be(bytes, dataEnd) !== crc32(bytes.slice(offset + 4, dataEnd))) return null;
		const chunk = { type: fourCC(bytes, offset + 4), start: offset, dataStart, dataEnd, end };
		chunks.push(chunk);
		offset = end;
		if (chunk.type === 'IEND') {
			sawEnd = true;
			break;
		}
	}
	return sawEnd && offset === bytes.length ? chunks : null;
}

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const typeBytes = enc.encode(type);
	const crcBytes = concat([typeBytes, data]);
	const out = new Uint8Array(12 + data.length);
	putU32be(out, 0, data.length);
	out.set(typeBytes, 4);
	out.set(data, 8);
	putU32be(out, 8 + data.length, crc32(crcBytes));
	return out;
}

interface JpegSegment {
	start: number;
	end: number;
	marker: number;
	payloadStart: number;
	payloadEnd: number;
}

interface JpegLayout {
	segments: JpegSegment[];
}

function isJpegStandaloneMarker(marker: number): boolean {
	return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9);
}

function parseJpeg(bytes: Uint8Array): JpegLayout | null {
	if (
		bytes.length < 2 || bytes.length > MAX_CONTAINER_BYTES ||
		bytes[0] !== 0xff || bytes[1] !== 0xd8
	) return null;
	const segments: JpegSegment[] = [];
	let offset = 2;
	while (offset < bytes.length) {
		if (bytes[offset] !== 0xff) return null;
		const start = offset;
		while (offset < bytes.length && bytes[offset] === 0xff) offset++;
		if (offset >= bytes.length) return null;
		const marker = bytes[offset++];
		if (marker === 0xda || marker === 0xd9) return { segments };
		if (isJpegStandaloneMarker(marker)) {
			segments.push({ start, end: offset, marker, payloadStart: offset, payloadEnd: offset });
			continue;
		}
		if (offset + 2 > bytes.length) return null;
		const length = u16be(bytes, offset);
		if (length < 2 || offset + length > bytes.length) return null;
		const payloadStart = offset + 2;
		const payloadEnd = offset + length;
		segments.push({ start, end: payloadEnd, marker, payloadStart, payloadEnd });
		offset = payloadEnd;
		if (marker === 0xda) return { segments };
	}
	return null;
}

const JPEG_BBP_MAGIC = enc.encode('BBPJ');
const JPEG_BBP_HEADER_BYTES = 9;
const JPEG_APP_PAYLOAD_BYTES = 0xffff - 2;

interface JpegFragment {
	sequence: number;
	count: number;
	data: Uint8Array;
}

function jpegFragment(bytes: Uint8Array, segment: JpegSegment): JpegFragment | null {
	if (segment.marker !== 0xeb) return null;
	const payload = bytes.slice(segment.payloadStart, segment.payloadEnd);
	if (payload.length < JPEG_BBP_HEADER_BYTES || !bytesEqual(payload.slice(0, 4), JPEG_BBP_MAGIC)) return null;
	if (payload[4] !== 0x01) return null;
	return {
		sequence: u16be(payload, 5),
		count: u16be(payload, 7),
		data: payload.slice(JPEG_BBP_HEADER_BYTES)
	};
}

interface JpegBbpPayload {
	superbox: Uint8Array;
	segments: JpegSegment[];
}

function readJpegBbpPayload(bytes: Uint8Array, layout: JpegLayout): JpegBbpPayload | null {
	const fragments: Array<JpegFragment | null> = [];
	const fragmentSegments: JpegSegment[] = [];
	let expectedCount: number | null = null;
	for (const segment of layout.segments) {
		if (segment.marker !== 0xeb) continue;
		const payload = bytes.slice(segment.payloadStart, segment.payloadEnd);
		if (cborFromSuperbox(payload)) return { superbox: payload, segments: [segment] };
		const fragment = jpegFragment(bytes, segment);
		const hasBbpMagic = payload.length >= JPEG_BBP_MAGIC.length && bytesEqual(payload.slice(0, 4), JPEG_BBP_MAGIC);
		if (!fragment) {
			if (hasBbpMagic) return null;
			continue;
		}
		if (fragment.count === 0 || fragment.sequence >= fragment.count) return null;
		if (expectedCount === null) expectedCount = fragment.count;
		if (fragment.count !== expectedCount || fragments[fragment.sequence]) return null;
		fragments[fragment.sequence] = fragment;
		fragmentSegments.push(segment);
	}
	if (expectedCount === null || fragments.length !== expectedCount) return null;
	const ordered = Array.from({ length: expectedCount }, (_, index) => fragments[index]);
	if (ordered.some((fragment) => fragment === null || fragment === undefined)) return null;
	return { superbox: concat(ordered.map((fragment) => fragment!.data)), segments: fragmentSegments };
}

function jpegSegments(superbox: Uint8Array): Uint8Array[] {
	const fragmentBytes = JPEG_APP_PAYLOAD_BYTES - JPEG_BBP_HEADER_BYTES;
	const count = Math.ceil(superbox.length / fragmentBytes);
	if (count === 0 || count > 0xffff) throw new Error('BBP JUMBF payload is too large for JPEG APP11');
	return Array.from({ length: count }, (_, sequence) => {
		const part = superbox.slice(sequence * fragmentBytes, (sequence + 1) * fragmentBytes);
		const payload = new Uint8Array(JPEG_BBP_HEADER_BYTES + part.length);
		payload.set(JPEG_BBP_MAGIC, 0);
		payload[4] = 0x01;
		putU16be(payload, 5, sequence);
		putU16be(payload, 7, count);
		payload.set(part, JPEG_BBP_HEADER_BYTES);
		const segment = new Uint8Array(4 + payload.length);
		segment[0] = 0xff;
		segment[1] = 0xeb;
		putU16be(segment, 2, payload.length + 2);
		segment.set(payload, 4);
		return segment;
	});
}

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1']);

interface IsoBox {
	start: number;
	end: number;
	type: string;
	contentStart: number;
	contentEnd: number;
}

interface IsoLayout {
	boxes: IsoBox[];
}

function u64be(bytes: Uint8Array, offset: number): number | null {
	ensureFixedWidth(bytes, offset, 8);
	const high = u32be(bytes, offset);
	const low = u32be(bytes, offset + 4);
	const value = high * 0x100000000 + low;
	return Number.isSafeInteger(value) ? value : null;
}

function isHeifFileType(bytes: Uint8Array, box: IsoBox): boolean {
	if (box.type !== 'ftyp' || box.contentEnd - box.contentStart < 8) return false;
	if (HEIF_BRANDS.has(fourCC(bytes, box.contentStart))) return true;
	for (let offset = box.contentStart + 8; offset + 4 <= box.contentEnd; offset += 4) {
		if (HEIF_BRANDS.has(fourCC(bytes, offset))) return true;
	}
	return false;
}

function parseIsoBmff(bytes: Uint8Array): IsoLayout | null {
	if (bytes.length < 16 || bytes.length > MAX_CONTAINER_BYTES) return null;
	const boxes: IsoBox[] = [];
	let offset = 0;
	while (offset + 8 <= bytes.length) {
		const start = offset;
		const size = u32be(bytes, offset);
		const type = fourCC(bytes, offset + 4);
		let headerBytes = 8;
		let end: number;
		if (size === 1) {
			if (offset + 16 > bytes.length) return null;
			const extendedSize = u64be(bytes, offset + 8);
			if (extendedSize === null || extendedSize < 16) return null;
			headerBytes = 16;
			end = offset + extendedSize;
		} else if (size === 0) {
			end = bytes.length;
		} else {
			if (size < 8) return null;
			end = offset + size;
		}
		if (end > bytes.length || end <= offset) return null;
		boxes.push({ type, start, end, contentStart: offset + headerBytes, contentEnd: end });
		offset = end;
		if (size === 0) break;
	}
	return offset === bytes.length && boxes.length > 0 && isHeifFileType(bytes, boxes[0]) ? { boxes } : null;
}

interface IsoBbpPayload {
	superbox: Uint8Array;
	box: IsoBox;
}

function readIsoBbpPayload(bytes: Uint8Array, layout: IsoLayout): IsoBbpPayload | null {
	for (const box of layout.boxes) {
		if (box.type === 'uuid' && box.contentEnd - box.contentStart >= 16) {
			const userType = bytes.slice(box.contentStart, box.contentStart + 16);
			const superbox = bytes.slice(box.contentStart + 16, box.contentEnd);
			if (bytesEqual(userType, BBP_JUMBF_UUID) && cborFromSuperbox(superbox)) return { superbox, box };
		}
		if (box.type === 'jumb') {
			const superbox = bytes.slice(box.start, box.end);
			if (cborFromSuperbox(superbox)) return { superbox, box };
		}
	}
	return null;
}

function isoUuidBox(superbox: Uint8Array): Uint8Array {
	const size = 8 + 16 + superbox.length;
	const out = new Uint8Array(size);
	putU32be(out, 0, size);
	out.set(enc.encode('uuid'), 4);
	out.set(BBP_JUMBF_UUID, 8);
	out.set(superbox, 24);
	return out;
}

// ── Public API ──────────────────────────────────────────────────────────────

/** Identify the image carrier supported by the BBP bindings. */
export function detectBbpCarrier(bytes: Uint8Array): BbpCarrier | null {
	if (parseRiff(bytes)) return 'webp';
	if (parseJpeg(bytes)) return 'jpeg';
	if (parsePng(bytes)) return 'png';
	if (parseIsoBmff(bytes)) return 'heif';
	return null;
}

/** Embed a CBOR payload as a BBP JUMBF box in a supported image carrier. */
export function normaliseBbpBase(base: Uint8Array): Uint8Array {
	const cleanBase = stripBbpPayload(base);
	const carrier = detectBbpCarrier(cleanBase);
	if (carrier === 'webp') {
		const parsed = parseRiff(cleanBase)!;
		const chunks = promoteWebp(parsed.map((c) => ({
			fourCC: c.fourCC,
			payload: cleanBase.slice(c.payloadStart, c.payloadStart + c.payloadLen)
		})));
		return buildWebp(chunks);
	}
	return cleanBase;
}

/** Embed a CBOR payload as a BBP JUMBF box in a supported image carrier. */
export function embedBbpPayload(base: Uint8Array, cborPayload: Uint8Array): Uint8Array {
	const cleanBase = normaliseBbpBase(base);
	const superbox = buildJumbfSuperbox(cborPayload);
	const carrier = detectBbpCarrier(cleanBase);
	if (carrier === 'webp') {
		const parsed = parseRiff(cleanBase)!;
		const chunks: WebpChunk[] = parsed.map((c) => ({
			fourCC: c.fourCC,
			payload: cleanBase.slice(c.payloadStart, c.payloadStart + c.payloadLen)
		}));
		chunks.push({ fourCC: JUMB_FOURCC, payload: superbox });
		return buildWebp(chunks);
	}
	if (carrier === 'jpeg') {
		return concat([cleanBase.slice(0, 2), ...jpegSegments(superbox), cleanBase.slice(2)]);
	}
	if (carrier === 'png') {
		const chunks = parsePng(cleanBase)!;
		const iend = chunks.find((chunk) => chunk.type === 'IEND');
		if (!iend) throw new Error('BBP: PNG image has no IEND chunk');
		return concat([cleanBase.slice(0, iend.start), pngChunk(PNG_BBP_CHUNK, superbox), cleanBase.slice(iend.start)]);
	}
	if (carrier === 'heif') return concat([cleanBase, isoUuidBox(superbox)]);
	throw new Error('BBP: base image must be WebP, JPEG, PNG, or HEIF');
}

/** Extract the CBOR payload from a BBP container, or null for ordinary images. */
export function extractBbpPayload(container: Uint8Array): Uint8Array | null {
	const carrier = detectBbpCarrier(container);
	if (carrier === 'webp') {
		const parsed = parseRiff(container)!;
		for (const c of parsed) {
			if (c.fourCC !== JUMB_FOURCC) continue;
			const cbor = cborFromSuperbox(container.slice(c.payloadStart, c.payloadStart + c.payloadLen));
			if (cbor) return cbor;
		}
	}
	if (carrier === 'jpeg') {
		const payload = readJpegBbpPayload(container, parseJpeg(container)!);
		return payload ? cborFromSuperbox(payload.superbox) : null;
	}
	if (carrier === 'png') {
		for (const chunk of parsePng(container)!) {
			if (chunk.type !== PNG_BBP_CHUNK) continue;
			const cbor = cborFromSuperbox(container.slice(chunk.dataStart, chunk.dataEnd));
			if (cbor) return cbor;
		}
	}
	if (carrier === 'heif') {
		const payload = readIsoBbpPayload(container, parseIsoBmff(container)!);
		return payload ? cborFromSuperbox(payload.superbox) : null;
	}
	return null;
}

/** True iff `bytes` carry a BBP JUMBF box (the dual-format discriminator). */
export function hasBbpBox(bytes: Uint8Array): boolean {
	return extractBbpPayload(bytes) !== null;
}

/** Return the carrier with the BBP JUMBF box removed. */
export function stripBbpPayload(container: Uint8Array): Uint8Array {
	const carrier = detectBbpCarrier(container);
	if (carrier === 'webp') {
		const parsed = parseRiff(container)!;
		const kept = parsed
			.filter((c) => {
				if (c.fourCC !== JUMB_FOURCC) return true;
				return cborFromSuperbox(container.slice(c.payloadStart, c.payloadStart + c.payloadLen)) === null;
			})
			.map((c) => ({
				fourCC: c.fourCC,
				payload: container.slice(c.payloadStart, c.payloadStart + c.payloadLen)
			}));
		return buildWebp(kept);
	}
	if (carrier === 'jpeg') {
		const layout = parseJpeg(container)!;
		const payload = readJpegBbpPayload(container, layout);
		if (!payload) return container.slice();
		const remove = new Set(payload.segments.map((segment) => segment.start));
		const parts: Uint8Array[] = [];
		let cursor = 0;
		for (const segment of payload.segments) {
			if (!remove.has(segment.start)) continue;
			parts.push(container.slice(cursor, segment.start));
			cursor = segment.end;
		}
		parts.push(container.slice(cursor));
		return concat(parts);
	}
	if (carrier === 'png') {
		const chunks = parsePng(container)!;
		const hasBbp = chunks.some(
			(chunk) => chunk.type === PNG_BBP_CHUNK && cborFromSuperbox(container.slice(chunk.dataStart, chunk.dataEnd)) !== null
		);
		if (!hasBbp) return container.slice();
		const iend = chunks.find((chunk) => chunk.type === 'IEND');
		if (!iend) return container.slice();
		const kept = chunks.filter(
			(chunk) =>
				chunk.type !== PNG_BBP_CHUNK || cborFromSuperbox(container.slice(chunk.dataStart, chunk.dataEnd)) === null
		);
		return concat([
			container.slice(0, 8),
			...kept.map((chunk) => pngChunk(chunk.type, container.slice(chunk.dataStart, chunk.dataEnd)))
		]);
	}
	if (carrier === 'heif') {
		const layout = parseIsoBmff(container)!;
		const payload = readIsoBbpPayload(container, layout);
		if (!payload) return container.slice();
		const remove = payload.box;
		return concat([container.slice(0, remove.start), container.slice(remove.end)]);
	}
	return container.slice();
}
