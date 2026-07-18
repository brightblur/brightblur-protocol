/**
 * Minimal, deterministic CBOR (RFC 8949) codec for the BBP payload.
 *
 * WHY hand-rolled rather than a dependency: the BBP payload is a small, fixed
 * struct (format.md §4-5) — a map of `{ v, entities }`, each entity a map of
 * `{ kind, body, wraps }`, each sealed body a map of `{ bbox, landmarks?, epoch,
 * pixels }`. The value types needed are exactly: unsigned/negative integers,
 * float64, byte strings, text strings, arrays, maps, and booleans/null. A
 * ~200-line self-contained codec covers all of them, adds zero supply-chain
 * surface, and — unlike the fast general CBOR libs (`cbor-x`) — needs no
 * `eval`/`new Function`, which makes it suitable for strict CSP environments.
 * It is client-side only.
 *
 * Encoding is definite-length and deterministic: integers use the shortest
 * head, map keys use length-first canonical encoded-byte order, and non-integer
 * numbers always encode as float64 so numeric round-trips are lossless.
 * Decoding enforces shortest heads and unambiguous keys, but intentionally
 * accepts the insertion-order maps emitted before canonical ordering shipped;
 * encrypted historical bodies cannot be server-migrated. Trailing bytes throw.
 */

import { CborDecodeError } from './errors';
export { CborDecodeError } from './errors';

export type CborValue =
	| number
	| bigint
	| boolean
	| null
	| string
	| Uint8Array
	| CborValue[]
	| { [key: string]: CborValue };

// ── Encode ────────────────────────────────────────────────────────────────

const MAJOR_UINT = 0;
const MAJOR_NEGINT = 1;
const MAJOR_BYTES = 2;
const MAJOR_TEXT = 3;
const MAJOR_ARRAY = 4;
const MAJOR_MAP = 5;
const MAX_CBOR_BYTES = 20 * 1024 * 1024;
const MAX_COLLECTION_ITEMS = 10_000;
const MAX_NESTING_DEPTH = 64;

/** Push a major-type head plus its (shortest-form) argument. */
function writeHead(out: number[], major: number, arg: number): void {
	if (!Number.isSafeInteger(arg) || arg < 0) {
		throw new RangeError('CBOR encode argument must be a non-negative safe integer');
	}
	const m = major << 5;
	if (arg < 24) {
		out.push(m | arg);
	} else if (arg < 0x100) {
		out.push(m | 24, arg);
	} else if (arg < 0x10000) {
		out.push(m | 25, (arg >> 8) & 0xff, arg & 0xff);
	} else if (arg < 0x100000000) {
		out.push(m | 26, (arg >>> 24) & 0xff, (arg >>> 16) & 0xff, (arg >>> 8) & 0xff, arg & 0xff);
	} else {
		// 64-bit argument (arg is an integer up to 2^53). Split into two 32-bit
		// words; JS bitwise ops are 32-bit so use arithmetic for the high word.
		const hi = Math.floor(arg / 0x100000000);
		const lo = arg % 0x100000000;
		out.push(
			m | 27,
			(hi >>> 24) & 0xff,
			(hi >>> 16) & 0xff,
			(hi >>> 8) & 0xff,
			hi & 0xff,
			(lo >>> 24) & 0xff,
			(lo >>> 16) & 0xff,
			(lo >>> 8) & 0xff,
			lo & 0xff
		);
	}
}

function writeInteger(out: number[], n: number): void {
	if (n >= 0) writeHead(out, MAJOR_UINT, n);
	else writeHead(out, MAJOR_NEGINT, -1 - n);
}

function writeBytes(out: number[], major: number, bytes: Uint8Array): void {
	if (bytes.length > MAX_CBOR_BYTES) throw new RangeError('CBOR string exceeds length limit');
	writeHead(out, major, bytes.length);
	for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
}

function compareCanonicalBytes(a: Uint8Array, b: Uint8Array): number {
	if (a.length !== b.length) return a.length - b.length;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return a[i] - b[i];
	}
	return 0;
}

function encodedTextKey(key: string): Uint8Array {
	const out: number[] = [];
	writeBytes(out, MAJOR_TEXT, new TextEncoder().encode(key));
	return Uint8Array.from(out);
}

function encodeInto(out: number[], value: CborValue): void {
	if (value === null || value === undefined) {
		out.push(0xf6); // null
		return;
	}
	if (typeof value === 'boolean') {
		out.push(value ? 0xf5 : 0xf4);
		return;
	}
	if (typeof value === 'bigint') {
		const number = Number(value);
		if (!Number.isSafeInteger(number) || BigInt(number) !== value) {
			throw new RangeError('CBOR bigint exceeds safe-integer range');
		}
		writeInteger(out, number);
		return;
	}
	if (typeof value === 'number') {
		if (Number.isInteger(value)) {
			if (!Number.isSafeInteger(value)) throw new RangeError('CBOR integer exceeds safe range');
			writeInteger(out, value);
		} else {
			// float64: 0xfb + 8-byte big-endian IEEE 754 double.
			const buf = new Uint8Array(8);
			new DataView(buf.buffer).setFloat64(0, value, false);
			out.push(0xfb);
			for (let i = 0; i < 8; i++) out.push(buf[i]);
		}
		return;
	}
	if (value instanceof Uint8Array) {
		writeBytes(out, MAJOR_BYTES, value);
		return;
	}
	if (typeof value === 'string') {
		writeBytes(out, MAJOR_TEXT, new TextEncoder().encode(value));
		return;
	}
	if (Array.isArray(value)) {
		if (value.length > MAX_COLLECTION_ITEMS) throw new RangeError('CBOR array exceeds item limit');
		writeHead(out, MAJOR_ARRAY, value.length);
		for (const v of value) encodeInto(out, v);
		return;
	}
	// Plain object → deterministic map ordered by canonical encoded key bytes.
	const keys = Object.keys(value)
		.map((key) => ({ key, encoded: encodedTextKey(key) }))
		.sort((a, b) => compareCanonicalBytes(a.encoded, b.encoded));
	if (keys.length > MAX_COLLECTION_ITEMS) throw new RangeError('CBOR map exceeds item limit');
	writeHead(out, MAJOR_MAP, keys.length);
	for (const { key, encoded } of keys) {
		for (const byte of encoded) out.push(byte);
		encodeInto(out, value[key]);
	}
}

export function cborEncode(value: CborValue): Uint8Array {
	const out: number[] = [];
	encodeInto(out, value);
	if (out.length > MAX_CBOR_BYTES) throw new RangeError('CBOR output exceeds length limit');
	return Uint8Array.from(out);
}

// ── Decode ──────────────────────────────────────────────────────────────────

function readU32(bytes: Uint8Array, pos: number): number {
	ensureAvailable(bytes, pos, 4);
	return (
		bytes[pos] * 0x1000000 + ((bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3])
	);
}

function ensureAvailable(bytes: Uint8Array, pos: number, width: number): void {
	if (pos < 0 || width < 0 || pos > bytes.length - width) {
		throw new CborDecodeError('unexpected end of input', 'TRUNCATED');
	}
}

/** Decode one item at `pos`; return the value and the next position. */
function decodeAt(bytes: Uint8Array, pos: number, depth = 0): [CborValue, number] {
	if (depth > MAX_NESTING_DEPTH) {
		throw new CborDecodeError('nesting exceeds practical depth limit', 'LENGTH_LIMIT');
	}
	if (pos >= bytes.length) throw new CborDecodeError('unexpected end of input', 'TRUNCATED');
	const ib = bytes[pos];
	const major = ib >> 5;
	const ai = ib & 0x1f;
	pos += 1;

	// Major type 7: simple values (false/true/null) and floats.
	if (major === 7) {
		if (ai === 20) return [false, pos];
		if (ai === 21) return [true, pos];
		if (ai === 22 || ai === 23) return [null, pos]; // null / undefined → null
		if (ai === 26) {
			ensureAvailable(bytes, pos, 4);
			const f = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getFloat32(0, false);
			return [f, pos + 4];
		}
		if (ai === 27) {
			ensureAvailable(bytes, pos, 8);
			const f = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getFloat64(0, false);
			return [f, pos + 8];
		}
		throw new CborDecodeError(`unsupported simple value ${ai}`, 'MALFORMED');
	}

	// Read the argument (length / integer value) for major types 0-6.
	let arg: number;
	if (ai < 24) {
		arg = ai;
	} else if (ai === 24) {
		ensureAvailable(bytes, pos, 1);
		arg = bytes[pos];
		pos += 1;
	} else if (ai === 25) {
		ensureAvailable(bytes, pos, 2);
		arg = (bytes[pos] << 8) | bytes[pos + 1];
		pos += 2;
	} else if (ai === 26) {
		ensureAvailable(bytes, pos, 4);
		arg = readU32(bytes, pos);
		pos += 4;
	} else if (ai === 27) {
		ensureAvailable(bytes, pos, 8);
		arg = readU32(bytes, pos) * 0x100000000 + readU32(bytes, pos + 4);
		pos += 8;
	} else {
		throw new CborDecodeError(`unsupported additional-info ${ai}`, 'MALFORMED');
	}
	if (
		(ai === 24 && arg < 24) ||
		(ai === 25 && arg <= 0xff) ||
		(ai === 26 && arg <= 0xffff) ||
		(ai === 27 && arg <= 0xffffffff)
	) {
		throw new CborDecodeError('argument does not use its shortest head', 'NON_CANONICAL');
	}
	if (!Number.isSafeInteger(arg)) {
		throw new CborDecodeError('integer or length exceeds safe-integer range', 'UNSAFE_INTEGER');
	}
	if ((major === MAJOR_BYTES || major === MAJOR_TEXT) && arg > MAX_CBOR_BYTES) {
		throw new CborDecodeError('byte or text string exceeds practical length limit', 'LENGTH_LIMIT');
	}
	if ((major === MAJOR_ARRAY || major === MAJOR_MAP) && arg > MAX_COLLECTION_ITEMS) {
		throw new CborDecodeError('collection exceeds practical item limit', 'LENGTH_LIMIT');
	}

	switch (major) {
		case MAJOR_UINT:
			return [arg, pos];
		case MAJOR_NEGINT:
			if (arg === Number.MAX_SAFE_INTEGER) {
				throw new CborDecodeError('negative integer exceeds safe-integer range', 'UNSAFE_INTEGER');
			}
			return [-1 - arg, pos];
		case MAJOR_BYTES: {
			const end = pos + arg;
			if (end > bytes.length) throw new CborDecodeError('byte string overruns input', 'TRUNCATED');
			return [bytes.slice(pos, end), end];
		}
		case MAJOR_TEXT: {
			const end = pos + arg;
			if (end > bytes.length) throw new CborDecodeError('text string overruns input', 'TRUNCATED');
			try {
				return [new TextDecoder('utf-8', { fatal: true }).decode(bytes.slice(pos, end)), end];
			} catch (error) {
				throw new CborDecodeError('invalid UTF-8 text string', 'MALFORMED', { cause: error });
			}
		}
		case MAJOR_ARRAY: {
			const arr: CborValue[] = [];
			for (let i = 0; i < arg; i++) {
				const [v, next] = decodeAt(bytes, pos, depth + 1);
				arr.push(v);
				pos = next;
			}
			return [arr, pos];
		}
		case MAJOR_MAP: {
			const obj: { [key: string]: CborValue } = {};
			for (let i = 0; i < arg; i++) {
				const [k, afterKey] = decodeAt(bytes, pos, depth + 1);
				if (typeof k !== 'string') {
					throw new CborDecodeError('non-string map key', 'TYPE_MISMATCH');
				}
				if (Object.hasOwn(obj, k)) {
					throw new CborDecodeError(`duplicate map key ${JSON.stringify(k)}`, 'DUPLICATE_KEY');
				}
				const [v, afterVal] = decodeAt(bytes, afterKey, depth + 1);
				Object.defineProperty(obj, k, {
					value: v,
					enumerable: true,
					writable: true,
					configurable: true
				});
				pos = afterVal;
			}
			return [obj, pos];
		}
		default:
			throw new CborDecodeError(`unsupported major type ${major}`, 'MALFORMED');
	}
}

export function cborDecode(bytes: Uint8Array): CborValue {
	try {
		if (bytes.length > MAX_CBOR_BYTES) {
			throw new CborDecodeError('input exceeds practical length limit', 'LENGTH_LIMIT');
		}
		const [value, next] = decodeAt(bytes, 0);
		if (next !== bytes.length) {
			throw new CborDecodeError('trailing bytes after value', 'MALFORMED');
		}
		return value;
	} catch (error) {
		if (error instanceof CborDecodeError) throw error;
		const code = error instanceof RangeError ? 'TRUNCATED' : 'MALFORMED';
		throw new CborDecodeError('decode failed', code, { cause: error });
	}
}
