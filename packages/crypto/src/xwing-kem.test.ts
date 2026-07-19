import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	BBP_XWING_PROFILE,
	combineKey,
	decrypt,
	deriveMasterSeed,
	encrypt,
	generateDeterministicKeypair,
	generateKeypair,
	splitKey
} from './index';
import {
	bbp_xwing_decapsulate,
	bbp_xwing_encapsulate_deterministic,
	bbp_xwing_keypair_from_seed
} from './wasm';

interface KatVector {
	seed: string;
	eseed: string;
	ss: string;
	sk: string;
	pk: string;
	ct: string;
}

const KAT: KatVector[] = JSON.parse(
	readFileSync(new URL('./fixtures/xwing-kat.json', import.meta.url), 'utf8')
);

const hexToBytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'));
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const PUBLIC_KEY_BYTES = 1216;
const PRIVATE_KEY_BYTES = 32;
const CIPHERTEXT_BYTES = 1120;

describe('Rust/WASM X-Wing draft-08 conformance', () => {
	it('uses the frozen BBP profile', () => {
		expect(BBP_XWING_PROFILE).toBe('xwing-draft08');
	});

	it('reproduces every committed key-generation vector', async () => {
		for (const vector of KAT) {
			const keypair = await bbp_xwing_keypair_from_seed(hexToBytes(vector.seed));
			expect(hex(keypair.slice(0, PUBLIC_KEY_BYTES))).toBe(vector.pk);
			expect(hex(keypair.slice(PUBLIC_KEY_BYTES))).toBe(vector.sk);
		}
	});

	it('reproduces every committed deterministic encapsulation vector', async () => {
		for (const vector of KAT) {
			const keypair = await bbp_xwing_keypair_from_seed(hexToBytes(vector.seed));
			const result = await bbp_xwing_encapsulate_deterministic(
				keypair.slice(0, PUBLIC_KEY_BYTES),
				hexToBytes(vector.eseed)
			);
			expect(hex(result.slice(0, CIPHERTEXT_BYTES))).toBe(vector.ct);
			expect(hex(result.slice(CIPHERTEXT_BYTES))).toBe(vector.ss);
		}
	});

	it('reproduces every committed decapsulation vector', async () => {
		for (const vector of KAT) {
			const shared = await bbp_xwing_decapsulate(hexToBytes(vector.ct), hexToBytes(vector.sk));
			expect(hex(shared)).toBe(vector.ss);
		}
	});

	it('matches the legacy Argon2id master-seed vector', async () => {
		const mnemonic =
			'legal winner thank year wave sausage worth useful legal winner thank yellow';
		const seed = await deriveMasterSeed(mnemonic);
		expect(hex(seed)).toBe(
			'bfb10f6e25a8f10b85e90e25d77bb9d057f62894667a2d44dd2ca66affd1c3c380a6cced2e13e56122985171794be4326b0593621221705c8c02a4be7401264ed6ab85b75736ab59adbfcc82cef58492b4b7ed8918a7b4e5141aa596036c3abb'
		);
	});
});

describe('BBP encryption through Rust/WASM', () => {
	it('generates the expected key sizes and round-trips a wrap', async () => {
		const keypair = await generateKeypair();
		expect(keypair.publicKey).toHaveLength(PUBLIC_KEY_BYTES);
		expect(keypair.privateKey).toHaveLength(PRIVATE_KEY_BYTES);
		const message = new TextEncoder().encode('rust wasm bbp');
		const envelope = await encrypt(message, keypair.publicKey);
		expect(await decrypt(envelope, keypair.privateKey)).toEqual(message);
	});

	it('rejects the wrong private key', async () => {
		const keypair = await generateKeypair();
		const wrong = await generateKeypair();
		const envelope = await encrypt(new Uint8Array([1, 2, 3]), keypair.publicKey);
		await expect(decrypt(envelope, wrong.privateKey)).rejects.toThrow();
	});

	it('never emits the abandoned trial-tag envelope through legacy options', async () => {
		const a = await generateKeypair();
		const b = await generateKeypair();
		const message = new TextEncoder().encode('two recipients');
		const legacyCall = encrypt as unknown as (
			data: Uint8Array,
			keys: Uint8Array[],
			options: { trialTag: true }
		) => Promise<{ ciphertext: Uint8Array; wrappedKeys: Uint8Array[] }>;
		const result = await legacyCall(message, [a.publicKey, b.publicKey], { trialTag: true });
		expect(result.wrappedKeys.every((wrap) => wrap[0] === 0x01)).toBe(true);
		expect(await decrypt(result.ciphertext, result.wrappedKeys[0], a.privateKey)).toEqual(message);
		expect(await decrypt(result.ciphertext, result.wrappedKeys[1], b.privateKey)).toEqual(message);
	});

	it('preserves deterministic BBP key derivation', async () => {
		const seed = new Uint8Array(96).map((_, index) => (index * 5 + 1) & 0xff);
		const first = await generateDeterministicKeypair(seed);
		const second = await generateDeterministicKeypair(seed);
		expect(first.publicKey).toEqual(second.publicKey);
		expect(first.privateKey).toEqual(second.privateKey);
	});

	it('keeps intersection halves independent and recombinable', async () => {
		const [a, b] = await splitKey();
		const combined = combineKey([a, b]);
		expect(combineKey([a, combined])).toEqual(b);
	});
});
