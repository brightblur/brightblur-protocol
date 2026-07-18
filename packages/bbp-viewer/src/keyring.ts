export type BbpPrivateKey = string | ArrayBuffer | Uint8Array;

type PrivateKeyListener = () => void;

let sharedPrivateKeys: BbpPrivateKey[] = [];
const listeners = new Set<PrivateKeyListener>();

export function copyPrivateKey(value: BbpPrivateKey): BbpPrivateKey {
	if (typeof value === 'string') return value;
	if (value instanceof Uint8Array) return new Uint8Array(value);
	if (value instanceof ArrayBuffer) return value.slice(0);
	throw new TypeError('Private keys must be strings, Uint8Arrays, or ArrayBuffers');
}

function wipePrivateKey(value: BbpPrivateKey): void {
	if (value instanceof Uint8Array) value.fill(0);
	if (value instanceof ArrayBuffer) new Uint8Array(value).fill(0);
}

export function privateKeySnapshot(): BbpPrivateKey[] {
	return sharedPrivateKeys.map(copyPrivateKey);
}

export function subscribeToBbpViewerPrivateKeys(listener: PrivateKeyListener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function setBbpViewerPrivateKeys(values: readonly BbpPrivateKey[]): void {
	const nextValues = values.map(copyPrivateKey);
	sharedPrivateKeys.forEach(wipePrivateKey);
	sharedPrivateKeys = nextValues;
	listeners.forEach((listener) => listener());
}

export function clearBbpViewerPrivateKeys(): void {
	setBbpViewerPrivateKeys([]);
}
