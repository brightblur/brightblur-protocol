import init, {
	bbp_decrypt_content as rustDecryptContent,
	bbp_decrypt_wrap as rustDecryptWrap,
	bbp_derive_master_seed as rustDeriveMasterSeed,
	bbp_encrypt_content as rustEncryptContent,
	bbp_encrypt_wrap as rustEncryptWrap,
	bbp_generate_deterministic_keypair as rustGenerateDeterministicKeypair,
	bbp_generate_keypair as rustGenerateKeypair,
	bbp_matches_trial_tag as rustMatchesTrialTag,
	bbp_random_bytes as rustRandomBytes,
	bbp_sha256 as rustSha256,
	bbp_split_key as rustSplitKey,
	bbp_xwing_decapsulate as rustXwingDecapsulate,
	bbp_xwing_encapsulate_deterministic as rustXwingEncapsulateDeterministic,
	bbp_xwing_keypair_from_seed as rustXwingKeypairFromSeed
} from '../wasm/bbp_crypto.js';

const wasmUrl = new URL('../wasm/bbp_crypto_bg.wasm', import.meta.url);
const processLike = (globalThis as typeof globalThis & {
	process?: { versions?: { node?: string } };
}).process;

const ready = processLike?.versions?.node
	? (async () => {
			const nodeFsSpecifier = 'node:fs/promises';
			const { readFile } = (await import(/* @vite-ignore */ nodeFsSpecifier)) as unknown as {
				readFile(path: URL): Promise<Uint8Array>;
			};
			await init(await readFile(wasmUrl));
		})()
	: init(wasmUrl).then(() => undefined);

export async function bbp_decrypt_content(
	ciphertext: Uint8Array,
	contentKey: Uint8Array
): Promise<Uint8Array> {
	await ready;
	return rustDecryptContent(ciphertext, contentKey);
}

export async function bbp_decrypt_wrap(
	envelope: Uint8Array,
	privateKey: Uint8Array
): Promise<Uint8Array> {
	await ready;
	return rustDecryptWrap(envelope, privateKey);
}

export async function bbp_derive_master_seed(mnemonic: Uint8Array): Promise<Uint8Array> {
	await ready;
	return rustDeriveMasterSeed(mnemonic);
}

export async function bbp_encrypt_content(
	plaintext: Uint8Array,
	contentKey: Uint8Array
): Promise<Uint8Array> {
	await ready;
	return rustEncryptContent(plaintext, contentKey);
}

export async function bbp_encrypt_wrap(
	data: Uint8Array,
	publicKey: Uint8Array,
	trialTag: boolean
): Promise<Uint8Array> {
	await ready;
	return rustEncryptWrap(data, publicKey, trialTag);
}

export async function bbp_generate_deterministic_keypair(
	masterSeed: Uint8Array
): Promise<Uint8Array> {
	await ready;
	return rustGenerateDeterministicKeypair(masterSeed);
}

export async function bbp_generate_keypair(): Promise<Uint8Array> {
	await ready;
	return rustGenerateKeypair();
}

export async function bbp_matches_trial_tag(
	envelope: Uint8Array,
	privateKey: Uint8Array
): Promise<boolean> {
	await ready;
	return rustMatchesTrialTag(envelope, privateKey);
}

export async function bbp_random_bytes(length: number): Promise<Uint8Array> {
	await ready;
	return rustRandomBytes(length);
}

export async function bbp_sha256(bytes: Uint8Array): Promise<Uint8Array> {
	await ready;
	return rustSha256(bytes);
}

export async function bbp_split_key(shareCount: number): Promise<Uint8Array> {
	await ready;
	return rustSplitKey(shareCount);
}

export async function bbp_xwing_decapsulate(
	ciphertext: Uint8Array,
	privateKey: Uint8Array
): Promise<Uint8Array> {
	await ready;
	return rustXwingDecapsulate(ciphertext, privateKey);
}

export async function bbp_xwing_encapsulate_deterministic(
	publicKey: Uint8Array,
	randomness: Uint8Array
): Promise<Uint8Array> {
	await ready;
	return rustXwingEncapsulateDeterministic(publicKey, randomness);
}

export async function bbp_xwing_keypair_from_seed(seed: Uint8Array): Promise<Uint8Array> {
	await ready;
	return rustXwingKeypairFromSeed(seed);
}
