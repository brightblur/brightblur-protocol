import { readFile, writeFile } from 'node:fs/promises';

import { bbpEncodeLowLevel } from '../packages/bbp/dist/index.mjs';
import { deriveMasterSeed, generateDeterministicKeypair } from '../packages/crypto/dist/index.mjs';

const phrases = [
	'legal winner thank year wave sausage worth useful legal winner thank yellow',
	'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
	'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'
];
const base = new Uint8Array(await readFile(new URL('../apps/bbp-preview/public/demo/A-B-2.jpg', import.meta.url)));
const intersectionPixels = new Uint8Array(Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
	'base64'
));
const keypairs = [];

for (const phrase of phrases) {
	const seed = await deriveMasterSeed(phrase);
	const keypair = await generateDeterministicKeypair(seed);
	seed.fill(0);
	keypairs.push(keypair);
}

const fixture = await bbpEncodeLowLevel({
	base,
	regions: keypairs.slice(0, 2).map((keypair, index) => ({
		bbox: index === 0
			? { x: 0.13, y: 0.41, width: 0.17, height: 0.31 }
			: { x: 0.27, y: 0.12, width: 0.19, height: 0.35 },
		epoch: 0,
		pixels: base,
		recipientPublicKey: keypair.publicKey
	})),
	intersections: [{
		bbox: { x: 0.27, y: 0.41, width: 0.03, height: 0.06 },
		pixels: intersectionPixels,
		recipients: keypairs.map((keypair, epoch) => ({
			publicKey: keypair.publicKey,
			epoch
		}))
	}]
});

await writeFile(new URL('../apps/bbp-preview-macos/Tests/BBPPreviewMacOSTests/Fixtures/native-fixture.jpg', import.meta.url), fixture);
