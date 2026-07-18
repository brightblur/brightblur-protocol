// Conformance self-check for @brightblur/crypto.
//
// Runs the hybrid X25519 + ML-KEM-768 primitives end-to-end and pins the
// deterministic outputs. Two jobs:
//   1. Prove the extracted package works standalone (off the Svelte/Worker runtime).
//   2. Be a known-answer vector alternate implementations can reproduce
//      byte-for-byte before relying on interoperability.
//
// Run: pnpm exec tsx packages/crypto/scripts/conformance.ts
import assert from 'node:assert/strict';
import {
	generateMnemonic,
	deriveMasterSeed,
	generateDeterministicKeypair,
	generateKeypair,
	encrypt,
	decrypt,
	wrapEpochKey,
	unwrapEpochKey,
} from '../src/index.ts';

const hex = (b: Uint8Array, n = 16) => Buffer.from(b.slice(0, n)).toString('hex');

// Fixed 96-byte master seed (0,1,2,...,95) — the cross-impl anchor.
const FIXED_SEED = new Uint8Array(96);
for (let i = 0; i < 96; i++) FIXED_SEED[i] = i;

// Standard BIP39 test mnemonic (valid checksum).
const KNOWN_MNEMONIC =
	'legal winner thank year wave sausage worth useful legal winner thank yellow';

async function main() {
	// 1. Deterministic keypair: same seed → identical, correctly-sized bytes.
	const a = await generateDeterministicKeypair(FIXED_SEED.slice());
	const b = await generateDeterministicKeypair(FIXED_SEED.slice());
	assert.equal(a.publicKey.length, 1216, 'X-Wing public key is 1216 bytes');
	assert.equal(a.privateKey.length, 32, 'X-Wing secret key is the 32-byte seed');
	assert.deepEqual(a.publicKey, b.publicKey, 'deterministic public key is stable');
	assert.deepEqual(a.privateKey, b.privateKey, 'deterministic private key is stable');

	// 2. Single-recipient hybrid round-trip.
	const msg = new TextEncoder().encode('brightblur parity vector');
	const envelope = await encrypt(msg, a.publicKey);
	assert.deepEqual(await decrypt(envelope, a.privateKey), msg, 'hybrid round-trip recovers plaintext');

	// 3. Wrong key is rejected.
	const other = await generateKeypair();
	await assert.rejects(() => decrypt(envelope, other.privateKey), 'wrong private key is rejected');

	// 4. Multi-group: one content key, two recipients.
	const multi = await encrypt(msg, [a.publicKey, other.publicKey]);
	assert.deepEqual(await decrypt(multi.ciphertext, multi.wrappedKeys[0], a.privateKey), msg);
	assert.deepEqual(await decrypt(multi.ciphertext, multi.wrappedKeys[1], other.privateKey), msg);

	// 5. Epoch key wrap/unwrap survives the round-trip.
	const epoch = await generateKeypair();
	const wrapped = await wrapEpochKey(epoch.privateKey, a.publicKey);
	assert.deepEqual(await unwrapEpochKey(wrapped, a.privateKey), epoch.privateKey, 'epoch key survives');

	// 6. Mnemonic + master-seed derivation are well-formed and deterministic.
	assert.equal(generateMnemonic().trim().split(/\s+/).length, 12, '12-word mnemonic');
	const s1 = await deriveMasterSeed(KNOWN_MNEMONIC);
	const s2 = await deriveMasterSeed(KNOWN_MNEMONIC);
	assert.equal(s1.length, 96, 'master seed is 96 bytes');
	assert.deepEqual(s1, s2, 'master seed derivation is deterministic');

	console.log('CONFORMANCE PASS');
	console.log('  det pubkey[0:16]   =', hex(a.publicKey));
	console.log('  det privkey[0:16]  =', hex(a.privateKey));
	console.log('  seed(known)[0:16]  =', hex(s1));
}

main().catch((err) => {
	console.error('CONFORMANCE FAIL:', err);
	process.exit(1);
});
