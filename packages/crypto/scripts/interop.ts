// Cross-impl interop harness for @brightblur/crypto.
//   no arg  → seal MESSAGE to the fixed keypair with the web/WASM backend, print the envelope hex.
//   <hex>   → open an externally produced envelope with the web/WASM backend.
// Both sides derive the SAME recipient keypair from FIXED_SEED (already proven
// byte-identical by conformance.ts), so only the ciphertext crosses platforms.
//
// Run: pnpm exec tsx packages/crypto/scripts/interop.ts [envelopeHex]
import { generateDeterministicKeypair, encrypt, decrypt } from '../src/index.ts';

const FIXED_SEED = new Uint8Array(96);
for (let i = 0; i < 96; i++) FIXED_SEED[i] = i;

// Distinctive fixed plaintext (raw bytes — no text-encoding dependency on RN).
const MESSAGE = Uint8Array.from([0xbb, 0x10, 0xb1, 0x0f, 0x6e, 0x42, 0x42, 0x18]);

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const unhex = (s: string) => new Uint8Array(Buffer.from(s, 'hex'));
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

const arg = process.argv[2];

async function main() {
	const kp = await generateDeterministicKeypair(FIXED_SEED.slice());
	if (arg) {
		const pt = await decrypt(unhex(arg), kp.privateKey);
		console.log('MOBILE_TO_WEB ' + (eq(pt, MESSAGE) ? 'PASS' : 'FAIL got=' + hex(pt)));
		return;
	}
	const envelope = await encrypt(MESSAGE, kp.publicKey);
	console.log('WEB_ENVELOPE_HEX=' + hex(envelope));
}

main().catch((e) => {
	console.error('ERR', e instanceof Error ? e.message : String(e));
	process.exit(1);
});
