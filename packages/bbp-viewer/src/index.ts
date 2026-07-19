import {
	bbpDecode,
	BBP_LIMITS,
	detectBbpCarrier,
	isBbpContainer,
	type BbpDecodeResult
} from '@brightblur/bbp';
import { compositeBbpImage, type BbpLayer, type RgbaImage } from '@brightblur/bbp-compositor';
import {
	copyPrivateKey,
	privateKeySnapshot,
	subscribeToBbpViewerPrivateKeys,
	type BbpPrivateKey
} from './keyring';
import { defaultViewerPanelRule } from './view-mode';

export { clearBbpViewerPrivateKeys, setBbpViewerPrivateKeys } from './keyring';
export type { BbpPrivateKey } from './keyring';

const PRIVATE_KEY_BYTES = 32;

export type BbpViewerSource = string | URL | Blob | ArrayBuffer | Uint8Array;

type Raster = {
	source: CanvasImageSource;
	width: number;
	height: number;
	close: () => void;
};

function rasterToRgba(raster: Raster): RgbaImage {
	const canvas = document.createElement('canvas');
	canvas.width = raster.width;
	canvas.height = raster.height;
	const context = canvas.getContext('2d')!;
	context.drawImage(raster.source, 0, 0);
	const image = context.getImageData(0, 0, canvas.width, canvas.height);
	return { width: image.width, height: image.height, data: image.data };
}

function paintRgba(canvas: HTMLCanvasElement, image: RgbaImage): void {
	canvas.width = image.width;
	canvas.height = image.height;
	const pixels = new Uint8ClampedArray(image.data.length);
	pixels.set(image.data);
	canvas.getContext('2d')!.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
}

function parsePrivateKey(value: string): Uint8Array {
	const compact = value.trim().replace(/\s+/g, '');
	const withoutPrefix = compact.replace(/^0x/i, '');
	const expectedHexLength = PRIVATE_KEY_BYTES * 2;

	if (new RegExp(`^[0-9a-f]{${expectedHexLength}}$`, 'i').test(withoutPrefix)) {
		const key = new Uint8Array(PRIVATE_KEY_BYTES);
		for (let index = 0; index < key.length; index++) {
			key[index] = Number.parseInt(withoutPrefix.slice(index * 2, index * 2 + 2), 16);
		}
		return key;
	}

	const base64 = compact.replace(/-/g, '+').replace(/_/g, '/');
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
		throw new Error('Private key must be 64 hex characters or base64');
	}

	try {
		const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
		const decoded = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
		if (decoded.length !== PRIVATE_KEY_BYTES) throw new Error('wrong length');
		return decoded;
	} catch {
		throw new Error('Private key must decode to exactly 32 bytes');
	}
}

function toPrivateKeyBytes(value: BbpPrivateKey): Uint8Array {
	if (typeof value === 'string') return parsePrivateKey(value);
	if (value instanceof Uint8Array) {
		if (value.byteLength !== PRIVATE_KEY_BYTES) throw new Error('Private key must be exactly 32 bytes');
		return new Uint8Array(value);
	}
	if (value instanceof ArrayBuffer) {
		if (value.byteLength !== PRIVATE_KEY_BYTES) throw new Error('Private key must be exactly 32 bytes');
		return new Uint8Array(value.slice(0));
	}
	throw new TypeError('Private keys must be strings, Uint8Arrays, or ArrayBuffers');
}

function parsePrivateKeysAttribute(value: string | null): BbpPrivateKey[] {
	if (!value?.trim()) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(value);
	} catch {
		throw new Error('private-keys must be a JSON array of encoded private keys');
	}
	if (!Array.isArray(parsed) || parsed.some((key) => typeof key !== 'string')) {
		throw new Error('private-keys must be a JSON array of encoded private keys');
	}
	return parsed;
}

async function sourceToBytes(source: BbpViewerSource): Promise<Uint8Array> {
	if (source instanceof Uint8Array) {
		if (source.byteLength > BBP_LIMITS.containerBytes) throw new Error('Image exceeds the BBP byte limit');
		return new Uint8Array(source);
	}
	if (source instanceof ArrayBuffer) {
		if (source.byteLength > BBP_LIMITS.containerBytes) throw new Error('Image exceeds the BBP byte limit');
		return new Uint8Array(source.slice(0));
	}
	if (source instanceof Blob) {
		if (source.size > BBP_LIMITS.containerBytes) throw new Error('Image exceeds the BBP byte limit');
		return new Uint8Array(await source.arrayBuffer());
	}

	const response = await fetch(source instanceof URL ? source.href : source);
	if (!response.ok) throw new Error(`Could not load BBP image (${response.status})`);
	const declaredLength = Number(response.headers.get('content-length'));
	if (Number.isFinite(declaredLength) && declaredLength > BBP_LIMITS.containerBytes) {
		throw new Error('Image exceeds the BBP byte limit');
	}
	if (!response.body) {
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.byteLength > BBP_LIMITS.containerBytes) throw new Error('Image exceeds the BBP byte limit');
		return bytes;
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > BBP_LIMITS.containerBytes) {
			await reader.cancel();
			throw new Error('Image exceeds the BBP byte limit');
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

function imageMimeType(bytes: Uint8Array): string {
	switch (detectBbpCarrier(bytes)) {
		case 'jpeg':
			return 'image/jpeg';
		case 'png':
			return 'image/png';
		case 'webp':
			return 'image/webp';
		case 'heif':
			return 'image/heif';
		default:
			return 'application/octet-stream';
	}
}

async function decodeRaster(bytes: Uint8Array): Promise<Raster> {
	const blob = new Blob([bytes as BlobPart], { type: imageMimeType(bytes) });
	if ('createImageBitmap' in globalThis) {
		const bitmap = await createImageBitmap(blob);
		if (
			bitmap.width > BBP_LIMITS.rasterDimension || bitmap.height > BBP_LIMITS.rasterDimension ||
			bitmap.width * bitmap.height > BBP_LIMITS.rasterPixels
		) {
			bitmap.close();
			throw new Error('Decoded image exceeds the BBP raster limit');
		}
		return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
	}

	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		if (
			image.naturalWidth > BBP_LIMITS.rasterDimension || image.naturalHeight > BBP_LIMITS.rasterDimension ||
			image.naturalWidth * image.naturalHeight > BBP_LIMITS.rasterPixels
		) throw new Error('Decoded image exceeds the BBP raster limit');
		return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => {} };
	} finally {
		URL.revokeObjectURL(url);
	}
}

const componentStyle = `
	:host {
		display: block;
		color: var(--ink, #111111);
		font-family: var(--font-sans, ui-sans-serif, system-ui, sans-serif);
		font-optical-sizing: auto;
	}

	.viewer {
		display: grid;
		gap: 12px;
		padding: 12px;
		background: var(--paper2, #f4f4f4);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 12px;
	}

	.stage {
		display: grid;
		gap: 12px;
	}

	.panel {
		display: grid;
		gap: 8px;
		padding: 8px;
		background: var(--paper, #ffffff);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
	}

	.label,
	.status {
		font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
		font-size: 11px;
		text-transform: uppercase;
	}

	.label {
		color: var(--ink3, #8a8a8a);
	}

	canvas {
		display: block;
		width: 100%;
		height: auto;
		background: var(--paper3, #eaeaea);
		border-radius: 6px;
	}

	.empty {
		margin: 0;
		padding: 24px 16px;
		background: var(--paper, #ffffff);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
		color: var(--ink2, #444444);
		font-size: 14px;
	}

	.status {
		box-sizing: border-box;
		height: 40px;
		margin: 0;
		padding: 10px 12px;
		overflow: hidden;
		background: var(--paper, #ffffff);
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
		color: var(--ink2, #444444);
		line-height: 18px;
		text-overflow: ellipsis;
		text-transform: none;
		white-space: nowrap;
	}

	.status[data-kind="success"] { color: var(--ink, #111111); }
	.status[data-kind="error"] {
		border-color: var(--danger-border, #fecaca);
		background: var(--danger-bg, #fef2f2);
		color: var(--danger, #dc2626);
	}

	.comparison { display: none; }

	:host([compare]) .stage {
		position: relative;
		isolation: isolate;
		display: grid;
		overflow: hidden;
		border: 1px solid var(--rule, #e5e5e5);
		border-radius: 8px;
		background: var(--paper3, #eaeaea);
	}

	:host([compare]) .panel {
		grid-area: 1 / 1;
		gap: 0;
		padding: 0;
		overflow: hidden;
		border: 0;
		border-radius: 0;
	}

	:host([compare]) .panel:first-of-type {
		z-index: 2;
		clip-path: inset(0 calc(100% - var(--bbp-reveal-position, 50%)) 0 0);
	}

	:host([compare]) .panel:last-of-type { z-index: 1; }
	:host([compare]) .panel .label { display: none; }
	:host([compare]) canvas { border-radius: 0; }

	:host([compare]) .comparison {
		position: relative;
		z-index: 3;
		display: block;
		grid-area: 1 / 1;
		pointer-events: none;
	}

	.comparison-label {
		position: absolute;
		top: 10px;
		z-index: 1;
		padding: 4px 7px;
		border-radius: 4px;
		background: rgb(17 17 17 / 78%);
		color: #ffffff;
		font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
		font-size: 10px;
		text-transform: uppercase;
	}

	.comparison-label:first-of-type { left: 10px; }
	.comparison-label:nth-of-type(2) { right: 10px; }

	.comparison-handle {
		position: absolute;
		top: 0;
		bottom: 0;
		left: var(--bbp-reveal-position, 50%);
		width: 2px;
		transform: translateX(-1px);
		background: #ffffff;
		box-shadow: 0 0 0 1px rgb(17 17 17 / 35%);
	}

	.comparison-grip {
		position: absolute;
		top: 50%;
		left: 50%;
		display: grid;
		width: 36px;
		height: 36px;
		place-items: center;
		transform: translate(-50%, -50%);
		border: 2px solid #ffffff;
		border-radius: 999px;
		background: var(--ink, #111111);
		color: #ffffff;
		font: 16px/1 var(--font-sans, ui-sans-serif, system-ui, sans-serif);
		box-shadow: 0 2px 10px rgb(17 17 17 / 30%);
	}

	.comparison input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: ew-resize;
		pointer-events: auto;
	}

	.comparison:focus-within .comparison-grip {
		outline: 3px solid var(--ink, #111111);
		outline-offset: 3px;
	}

	:host([mask-only]:not([compare])) .panel:first-of-type { display: none; }
	${defaultViewerPanelRule}
`;

export class BbpViewerElement extends HTMLElement {
	static observedAttributes = ['src', 'private-keys', 'mask-only'];

	private sourceValue: BbpViewerSource | null = null;
	private privateKeyValues: BbpPrivateKey[] = [];
	private privateKeyAttributeValues: BbpPrivateKey[] = [];
	private privateKeysOrigin: 'shared' | 'property' | 'attribute' = 'shared';
	private privateKeyAttributeError: Error | null = null;
	private unsubscribeSharedPrivateKeys: (() => void) | null = null;
	private renderGeneration = 0;
	private availableCanvas!: HTMLCanvasElement;
	private baseCanvas!: HTMLCanvasElement;
	private comparisonRange!: HTMLInputElement;
	private emptyMessage!: HTMLParagraphElement;
	private statusNode!: HTMLParagraphElement;

	constructor() {
		super();
		const shadow = this.attachShadow({ mode: 'open' });
		shadow.innerHTML = `
			<style>${componentStyle}</style>
			<div class="viewer" role="group" aria-label="BBP image previews">
				<p class="empty">Choose a BBP image to begin.</p>
				<div class="stage">
					<div class="panel">
						<div class="label">With available keys</div>
						<canvas aria-label="BBP image preview with available keys"></canvas>
					</div>
					<div class="panel">
						<div class="label">Undeciphered image</div>
						<canvas aria-label="Undeciphered BBP image"></canvas>
					</div>
					<div class="comparison">
						<span class="comparison-label" aria-hidden="true">Decrypted</span>
						<span class="comparison-label" aria-hidden="true">Safe base</span>
						<span class="comparison-handle" aria-hidden="true"><span class="comparison-grip">↔</span></span>
						<input type="range" min="0" max="100" value="50" aria-label="Reveal decrypted image" aria-valuetext="50% decrypted" />
					</div>
				</div>
				<p class="status" role="status" aria-live="polite">Choose a BBP image to begin.</p>
			</div>
		`;
		this.availableCanvas = shadow.querySelectorAll('canvas')[0]!;
		this.baseCanvas = shadow.querySelectorAll('canvas')[1]!;
		this.comparisonRange = shadow.querySelector<HTMLInputElement>('.comparison input')!;
		this.emptyMessage = shadow.querySelector<HTMLParagraphElement>('.empty')!;
		this.statusNode = shadow.querySelector<HTMLParagraphElement>('.status')!;
		this.comparisonRange.addEventListener('input', () => {
			this.setComparisonPosition(Number(this.comparisonRange.value));
		});
	}

	connectedCallback(): void {
		const configuredPosition = Number.parseFloat(
			getComputedStyle(this).getPropertyValue('--bbp-reveal-position')
		);
		if (Number.isFinite(configuredPosition)) this.setComparisonPosition(configuredPosition);
		this.unsubscribeSharedPrivateKeys ??= subscribeToBbpViewerPrivateKeys(() => {
			if (this.privateKeysOrigin === 'shared') this.requestRender();
		});
		this.requestRender();
	}

	private setComparisonPosition(percentage: number): void {
		const boundedPercentage = Math.min(100, Math.max(0, percentage));
		this.comparisonRange.value = String(boundedPercentage);
		this.style.setProperty('--bbp-reveal-position', `${boundedPercentage}%`);
		this.comparisonRange.setAttribute('aria-valuetext', `${boundedPercentage}% decrypted`);
	}

	disconnectedCallback(): void {
		this.unsubscribeSharedPrivateKeys?.();
		this.unsubscribeSharedPrivateKeys = null;
	}

	attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
		if (name === 'src') {
			this.sourceValue = newValue || null;
		}
		if (name === 'private-keys') {
			if (newValue === null) {
				this.privateKeyAttributeValues = [];
				this.privateKeyAttributeError = null;
				this.privateKeysOrigin = 'shared';
			} else {
				try {
					this.privateKeyAttributeValues = parsePrivateKeysAttribute(newValue);
					this.privateKeyAttributeError = null;
				} catch (error) {
					this.privateKeyAttributeValues = [];
					this.privateKeyAttributeError = error instanceof Error ? error : new Error('Invalid private-keys attribute');
				}
				this.privateKeysOrigin = 'attribute';
			}
		}
		this.requestRender();
	}

	get src(): BbpViewerSource | null {
		return this.sourceValue;
	}

	set src(value: BbpViewerSource | null) {
		this.sourceValue = value;
		this.requestRender();
	}

	get source(): BbpViewerSource | null {
		return this.src;
	}

	set source(value: BbpViewerSource | null) {
		this.src = value;
	}

	get privateKeys(): readonly BbpPrivateKey[] {
		if (this.privateKeysOrigin === 'shared') return privateKeySnapshot();
		const values = this.privateKeysOrigin === 'property' ? this.privateKeyValues : this.privateKeyAttributeValues;
		return values.map(copyPrivateKey);
	}

	set privateKeys(values: readonly BbpPrivateKey[]) {
		for (const value of this.privateKeyValues) {
			if (value instanceof Uint8Array) value.fill(0);
			if (value instanceof ArrayBuffer) new Uint8Array(value).fill(0);
		}
		this.privateKeyValues = values.map(copyPrivateKey);
		this.privateKeysOrigin = 'property';
		this.requestRender();
	}

	clearKeys(): void {
		this.privateKeys = [];
	}

	useSharedPrivateKeys(): void {
		for (const value of this.privateKeyValues) {
			if (value instanceof Uint8Array) value.fill(0);
			if (value instanceof ArrayBuffer) new Uint8Array(value).fill(0);
		}
		this.privateKeyValues = [];
		this.privateKeyAttributeValues = [];
		this.privateKeyAttributeError = null;
		this.privateKeysOrigin = 'shared';
		this.removeAttribute('private-keys');
		this.requestRender();
	}

	private requestRender(): void {
		if (this.isConnected) void this.render();
	}

	private setStatus(message: string, kind: 'neutral' | 'success' | 'error'): void {
		this.statusNode.textContent = message;
		this.statusNode.dataset.kind = kind;
	}

	private clearCanvases(): void {
		this.availableCanvas.width = 0;
		this.availableCanvas.height = 0;
		this.baseCanvas.width = 0;
		this.baseCanvas.height = 0;
		this.emptyMessage.hidden = false;
	}

	private async render(): Promise<void> {
		const generation = ++this.renderGeneration;
		const source = this.sourceValue;
		const transientKeys: Uint8Array[] = [];
		const decryptedBuffers: Uint8Array[] = [];
		if (!source) {
			this.clearCanvases();
			this.setStatus('Choose a BBP image to begin.', 'neutral');
			return;
		}

		this.emptyMessage.hidden = true;
		this.setStatus('Loading BBP image…', 'neutral');
		this.setAttribute('aria-busy', 'true');
		try {
			if (this.privateKeyAttributeError && this.privateKeysOrigin === 'attribute') {
				throw this.privateKeyAttributeError;
			}
			const bytes = await sourceToBytes(source);
			if (generation !== this.renderGeneration) return;
			if (!isBbpContainer(bytes)) {
				await this.renderPlainImage(bytes, generation);
				if (generation !== this.renderGeneration) return;
				this.setStatus('Plain image · no encrypted regions', 'neutral');
				this.dispatchEvent(
					new CustomEvent('bbp-rendered', {
						bubbles: true,
						composed: true,
						detail: { kind: 'normal', openedEntities: 0, entityCount: 0, entities: [] }
						})
				);
				return;
			}

			const configuredKeys = this.privateKeys;
			if (configuredKeys.length > BBP_LIMITS.candidatePrivateKeys) {
				throw new Error('Viewer exceeds the candidate private-key limit');
			}
			const keys = configuredKeys.map(toPrivateKeyBytes);
			transientKeys.push(...keys);
			const decoded = await bbpDecode(bytes, keys);
			decryptedBuffers.push(
				...decoded.regions.map(({ pixels }) => pixels),
				...decoded.intersections.map(({ pixels }) => pixels)
			);
			if (generation !== this.renderGeneration) return;
			await this.renderDecoded(decoded, generation);
			if (generation !== this.renderGeneration) return;

			const entities = [...decoded.regions, ...decoded.intersections];
			const openedEntities = entities.length;
			const openedEntityLabel = openedEntities === 1 ? 'entity' : 'entities';
			const keySuffix = keys.length
				? ` · ${openedEntities} encrypted ${openedEntityLabel} opened`
				: ' · safe base only';
			this.setStatus(`BBP v${decoded.version}${keySuffix}`, keys.length ? 'success' : 'neutral');
			this.dispatchEvent(
				new CustomEvent('bbp-rendered', {
					bubbles: true,
					composed: true,
					detail: {
						version: decoded.version,
						openedEntities,
						entityCount: decoded.regions.length + decoded.intersections.length,
						entities: entities.map((entity) =>
							entity.kind === 'region'
								? { kind: entity.kind, bbox: entity.bbox, epoch: entity.epoch }
								: { kind: entity.kind, bbox: entity.bbox, epochs: entity.epochs }
						)
					}
				})
			);
		} catch (error) {
			if (generation !== this.renderGeneration) return;
			this.clearCanvases();
			const message = error instanceof Error ? error.message : 'Could not render this BBP image';
			this.setStatus(message, 'error');
			this.dispatchEvent(new CustomEvent('bbp-error', { bubbles: true, composed: true, detail: { error } }));
		} finally {
			for (const key of transientKeys) key.fill(0);
			for (const buffer of decryptedBuffers) buffer.fill(0);
			if (generation === this.renderGeneration) this.removeAttribute('aria-busy');
		}
	}

	private async renderPlainImage(bytes: Uint8Array, generation: number): Promise<void> {
		const image = await decodeRaster(bytes);
		if (generation !== this.renderGeneration) {
			image.close();
			return;
		}
		for (const target of [this.availableCanvas, this.baseCanvas]) {
			target.width = image.width;
			target.height = image.height;
			target.getContext('2d')!.drawImage(image.source, 0, 0);
		}
		this.emptyMessage.hidden = true;
		image.close();
	}

	private async renderDecoded(decoded: BbpDecodeResult, generation: number): Promise<void> {
		const base = await decodeRaster(decoded.baseImageBytes);
		if (generation !== this.renderGeneration) {
			base.close();
			return;
		}

		const baseImage = rasterToRgba(base);
		base.close();

		const layers: BbpLayer[] = [];
		try {
			for (const entity of [...decoded.regions, ...decoded.intersections]) {
				const overlay = await decodeRaster(entity.pixels);
				if (generation !== this.renderGeneration) {
					overlay.close();
					return;
				}
				layers.push({ kind: entity.kind, image: rasterToRgba(overlay), bbox: entity.bbox });
				overlay.close();
			}

			paintRgba(this.baseCanvas, baseImage);
			const composited = compositeBbpImage(baseImage, layers);
			try {
				paintRgba(this.availableCanvas, composited);
			} finally {
				composited.data.fill(0);
			}
			this.emptyMessage.hidden = true;
		} finally {
			baseImage.data.fill(0);
			for (const layer of layers) layer.image.data.fill(0);
		}
	}
}

if (!customElements.get('bbp-viewer')) customElements.define('bbp-viewer', BbpViewerElement);
