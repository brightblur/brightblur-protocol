import { generateMnemonic as genMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import {
	bbp_decrypt_content,
	bbp_decrypt_wrap,
	bbp_derive_master_seed,
	bbp_encrypt_content,
	bbp_encrypt_wrap,
	bbp_generate_deterministic_keypair,
	bbp_generate_keypair,
	bbp_matches_trial_tag,
	bbp_random_bytes,
	bbp_sha256,
	bbp_split_key
} from './wasm.js';

// BBP's browser crypto path is the Rust core compiled to WebAssembly. The
// generated module is initialized by ./wasm.ts before these exports are used,
// while the public API remains compatible with the old async surface.

export const BBP_XWING_PROFILE = 'xwing-draft08' as const;

const XWING_PUBLIC_KEY_BYTES = 1216;
const XWING_PRIVATE_KEY_BYTES = 32;
const MASTER_SEED_BYTES = 96;
const SECRETBOX_KEY_BYTES = 32;
const MNEMONIC_ENTROPY_BITS = 128;

/** A composite X25519 + ML-KEM-768 keypair. */
export interface Keypair {
	publicKey: Uint8Array;
	privateKey: Uint8Array;
}

/** Result of encrypting data for multiple recipient groups. */
export interface MultiGroupCiphertext {
	ciphertext: Uint8Array;
	wrappedKeys: Uint8Array[];
}

/** Options controlling how a wrap envelope is produced. */
export interface EncryptOptions {
	trialTag?: boolean;
}

function decodeKeypair(encoded: Uint8Array): Keypair {
	const expected = XWING_PUBLIC_KEY_BYTES + XWING_PRIVATE_KEY_BYTES;
	if (encoded.length !== expected) {
		throw new Error(`Rust keypair has ${encoded.length} bytes; expected ${expected}`);
	}
	try {
		return {
			publicKey: encoded.slice(0, XWING_PUBLIC_KEY_BYTES),
			privateKey: encoded.slice(XWING_PUBLIC_KEY_BYTES)
		};
	} finally {
		encoded.fill(0);
	}
}

function bytesToHex(bytes: Uint8Array): string {
	let result = '';
	for (const byte of bytes) result += byte.toString(16).padStart(2, '0');
	return result;
}

/** Generate a 12-word BIP39 mnemonic for the key-management layer. */
export function generateMnemonic(): string {
	return genMnemonic(wordlist, MNEMONIC_ENTROPY_BITS);
}

/** SHA-256 hex through the shared Rust core. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	return bytesToHex(await bbp_sha256(bytes));
}

/** SHA-256 bytes through the shared Rust core. */
export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
	return bbp_sha256(bytes);
}

/** Canonicalise a recovery phrase before deriving its master seed. */
export function canonicaliseMnemonic(mnemonic: string): string {
	return mnemonic.normalize('NFKD').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Derive the stable 96-byte master seed through the shared Rust core. */
export async function deriveMasterSeed(mnemonic: string): Promise<Uint8Array> {
	const encoded = new TextEncoder().encode(canonicaliseMnemonic(mnemonic));
	try {
		return await bbp_derive_master_seed(encoded);
	} finally {
		encoded.fill(0);
	}
}

/** Generate a random X-Wing keypair using Rust/WASM. */
export async function generateKeypair(): Promise<Keypair> {
	return decodeKeypair(await bbp_generate_keypair());
}

/** Generate a deterministic X-Wing keypair from a 96-byte master seed. */
export async function generateDeterministicKeypair(masterSeed: Uint8Array): Promise<Keypair> {
	if (masterSeed.length !== MASTER_SEED_BYTES) {
		throw new Error(`Master seed must be ${MASTER_SEED_BYTES} bytes`);
	}
	return decodeKeypair(await bbp_generate_deterministic_keypair(masterSeed));
}

/** Generate a composite X-Wing keypair for use as an epoch key. */
export async function generateEpochKeypair(): Promise<Keypair> {
	return generateKeypair();
}

/** Encrypt data for one or more recipients using the Rust/WASM envelope core. */
export async function encrypt(
	data: Uint8Array,
	publicKey: Uint8Array,
	opts?: EncryptOptions
): Promise<Uint8Array>;
export async function encrypt(
	data: Uint8Array,
	publicKeys: Uint8Array[],
	opts?: EncryptOptions
): Promise<MultiGroupCiphertext>;
export async function encrypt(
	data: Uint8Array,
	keyOrKeys: Uint8Array | Uint8Array[],
	opts?: EncryptOptions
): Promise<Uint8Array | MultiGroupCiphertext> {
	if (!Array.isArray(keyOrKeys)) {
		return bbp_encrypt_wrap(data, keyOrKeys, opts?.trialTag === true);
	}
	if (keyOrKeys.length === 0) {
		throw new Error('At least one public key is required for multi-group encryption');
	}

	const contentKey = await bbp_random_bytes(SECRETBOX_KEY_BYTES);
	try {
		const ciphertext = await bbp_encrypt_content(data, contentKey);
		const wrappedKeys: Uint8Array[] = [];
		for (const publicKey of keyOrKeys) {
			wrappedKeys.push(await bbp_encrypt_wrap(contentKey, publicKey, opts?.trialTag === true));
		}
		return { ciphertext, wrappedKeys };
	} finally {
		contentKey.fill(0);
	}
}

/** Encrypt an additional body with a previously recovered content key. */
export async function encryptWithContentKey(
	data: Uint8Array,
	contentKey: Uint8Array
): Promise<Uint8Array> {
	return bbp_encrypt_content(data, contentKey);
}

/** Decrypt an additional body with a previously recovered content key. */
export async function decryptWithContentKey(
	ciphertext: Uint8Array,
	contentKey: Uint8Array
): Promise<Uint8Array> {
	return bbp_decrypt_content(ciphertext, contentKey);
}

/** Decrypt a single-group or multi-group BBP envelope. */
export async function decrypt(ciphertext: Uint8Array, privateKey: Uint8Array): Promise<Uint8Array>;
export async function decrypt(
	ciphertext: Uint8Array,
	wrappedKey: Uint8Array,
	privateKey: Uint8Array
): Promise<Uint8Array>;
export async function decrypt(
	ciphertext: Uint8Array,
	keyOrWrapped: Uint8Array,
	maybePrivateKey?: Uint8Array
): Promise<Uint8Array> {
	if (maybePrivateKey === undefined) {
		return bbp_decrypt_wrap(ciphertext, keyOrWrapped);
	}
	const contentKey = await bbp_decrypt_wrap(keyOrWrapped, maybePrivateKey);
	try {
		return await bbp_decrypt_content(ciphertext, contentKey);
	} finally {
		contentKey.fill(0);
	}
}

/** Test a trial tag without opening the wrap body. */
export async function matchesTrialTag(
	envelope: Uint8Array,
	privateKey: Uint8Array
): Promise<boolean> {
	return bbp_matches_trial_tag(envelope, privateKey);
}

export async function wrapEpochKey(
	epochPrivateKey: Uint8Array,
	recipientPublicKey: Uint8Array
): Promise<Uint8Array> {
	return encrypt(epochPrivateKey, recipientPublicKey);
}

export async function unwrapEpochKey(
	wrappedBlob: Uint8Array,
	recipientPrivateKey: Uint8Array
): Promise<Uint8Array> {
	return decrypt(wrappedBlob, recipientPrivateKey);
}

/** Produce independently random 32-byte shares for an N-party intersection. */
export async function splitKey(shareCount = 2): Promise<Uint8Array[]> {
	if (!Number.isSafeInteger(shareCount) || shareCount < 2 || shareCount > 16) {
		throw new Error('An intersection requires between 2 and 16 key shares');
	}
	const bytes = await bbp_split_key(shareCount);
	try {
		return Array.from({ length: shareCount }, (_, index) =>
			bytes.slice(index * SECRETBOX_KEY_BYTES, (index + 1) * SECRETBOX_KEY_BYTES)
		);
	} finally {
		bytes.fill(0);
	}
}

/** Combine every 32-byte intersection share with XOR. */
export function combineKey(shares: readonly Uint8Array[]): Uint8Array {
	if (shares.length < 2) {
		throw new Error('An intersection requires at least two key shares');
	}
	const result = new Uint8Array(SECRETBOX_KEY_BYTES);
	for (const share of shares) {
		if (share.byteLength !== SECRETBOX_KEY_BYTES) {
			throw new Error('Intersection share must be exactly 32 bytes');
		}
		for (let index = 0; index < result.length; index++) result[index] ^= share[index];
	}
	return result;
}
