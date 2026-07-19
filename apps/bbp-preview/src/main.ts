import {
	bbpEncodeLowLevel,
	isBbpContainer,
	type BoundingBox
} from '@brightblur/bbp';
import { generateKeypair } from '@brightblur/crypto';
import '@brightblur/bbp-viewer';
import type { BbpViewerElement } from '@brightblur/bbp-viewer';

const sourceFileInputNode = document.querySelector<HTMLInputElement>('#sourceFileInput');
const resetDemoButtonNode = document.querySelector<HTMLButtonElement>('#resetDemoButton');
const addKeyButtonNode = document.querySelector<HTMLButtonElement>('#addKeyButton');
const keyRowsNode = document.querySelector<HTMLDivElement>('#keyRows');
const squareRowsNode = document.querySelector<HTMLDivElement>('#squareRows');
const clearSquaresButtonNode = document.querySelector<HTMLButtonElement>('#clearSquaresButton');
const encryptButtonNode = document.querySelector<HTMLButtonElement>('#encryptButton');
const downloadFormatNode = document.querySelector<HTMLSelectElement>('#downloadFormat');
const uploadStatusNode = document.querySelector<HTMLDivElement>('#uploadStatus');
const sourceSummaryNode = document.querySelector<HTMLParagraphElement>('#sourceSummary');
const editorCanvasNode = document.querySelector<HTMLCanvasElement>('#editorCanvas');
const viewerNode = document.querySelector<BbpViewerElement>('#bbpViewer');
const workspaceNode = document.querySelector<HTMLDivElement>('#workspace');
const drawModeButtonNode = document.querySelector<HTMLButtonElement>('#drawModeButton');
const recipientCountNode = document.querySelector<HTMLSpanElement>('#recipientCount');
const redactionStyleNode = document.querySelector<HTMLSelectElement>('#redactionStyle');

if (
	!sourceFileInputNode ||
	!resetDemoButtonNode ||
	!addKeyButtonNode ||
	!keyRowsNode ||
	!squareRowsNode ||
	!clearSquaresButtonNode ||
	!encryptButtonNode ||
	!downloadFormatNode ||
	!uploadStatusNode ||
	!sourceSummaryNode ||
	!editorCanvasNode ||
	!viewerNode ||
	!workspaceNode ||
	!drawModeButtonNode ||
	!recipientCountNode ||
	!redactionStyleNode
) {
	throw new Error('BBP preview markup is incomplete');
}

const sourceFileInput = sourceFileInputNode;
const resetDemoButton = resetDemoButtonNode;
const addKeyButton = addKeyButtonNode;
const keyRows = keyRowsNode;
const squareRows = squareRowsNode;
const clearSquaresButton = clearSquaresButtonNode;
const encryptButton = encryptButtonNode;
const downloadFormat = downloadFormatNode;
const uploadStatus = uploadStatusNode;
const sourceSummary = sourceSummaryNode;
const editorCanvas = editorCanvasNode;
const viewer = viewerNode;
const workspace = workspaceNode;
const drawModeButton = drawModeButtonNode;
const recipientCount = recipientCountNode;
const redactionStyle = redactionStyleNode;

const editorContextNode = editorCanvas.getContext('2d');
if (!editorContextNode) throw new Error('Canvas 2D rendering is unavailable');
const editorContext = editorContextNode;
const inkColor = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();

type StatusKind = 'neutral' | 'success' | 'error';

type ExportFormat = 'webp' | 'jpeg' | 'png';

const EXPORT_FORMATS: Record<ExportFormat, { label: string; mime: string; extension: string }> = {
	jpeg: { label: 'JPEG', mime: 'image/jpeg', extension: 'jpg' },
	webp: { label: 'WebP', mime: 'image/webp', extension: 'webp' },
	png: { label: 'PNG', mime: 'image/png', extension: 'png' }
};

type PublicKeyEntry = {
	id: string;
	name: string;
	value: string;
};

type Square = {
	id: string;
	bbox: BoundingBox;
	keyId: string;
};

type TestKeyPair = {
	id: string;
	publicKey: string;
	privateKey: string;
};

type IntersectionPiece = {
	bbox: BoundingBox;
	squareIds: string[];
	keyIds: string[];
};

type Raster = {
	source: CanvasImageSource;
	width: number;
	height: number;
	close: () => void;
};

let keySequence = 1;
let squareSequence = 1;
let publicKeys: PublicKeyEntry[] = [{ id: `key-${keySequence++}`, name: 'Alice', value: '' }];
let squares: Square[] = [];
let testKeyPairs: TestKeyPair[] = [];
let enabledTestKeyIds = new Set<string>();
let sourceRaster: Raster | null = null;
let sourceFileName = '';
let draftSquare: BoundingBox | null = null;
let pointerStart: { x: number; y: number } | null = null;
let demoLoading = false;
let loadedViewerKeyCount = 0;
let openedViewerEntities = 0;
let encodeTimer: number | null = null;
const MOSAIC_COLUMNS = 5;
const MOSAIC_ROWS = 5;
const DEMO_IMAGE_URL = '/demo/A-B-2.jpg';
const DEMO_SQUARES: BoundingBox[] = [
	// Protected regions in the 3840 × 2160 demo image.
	{ x: 0.13, y: 0.41, width: 0.17, height: 0.31 },
	{ x: 0.27, y: 0.12, width: 0.19, height: 0.35 }
];

function setStatus(node: HTMLDivElement, message: string, kind: StatusKind = 'neutral'): void {
	node.textContent = message;
	node.dataset.kind = kind;
}

function setSourceSummary(message: string, kind: StatusKind = 'neutral'): void {
	sourceSummary.textContent = message;
	sourceSummary.dataset.kind = kind;
}

function activateWorkspace(mode: 'create' | 'viewer'): void {
	workspace.dataset.active = mode;
	drawModeButton.setAttribute('aria-pressed', String(mode === 'create'));
	const label = mode === 'create' ? 'Finish drawing' : 'Draw regions';
	drawModeButton.setAttribute('aria-label', label);
	drawModeButton.title = label;
	if (mode === 'viewer') schedulePreviewEncode();
}

function isValidPrivateKey(value: string): boolean {
	try {
		parseEncodedBytes(value, 32, 'Private key');
		return true;
	} catch {
		return false;
	}
}

function updateLoadedKeySummary(): void {
	const keyLabel = publicKeys.length === 1 ? 'key' : 'keys';
	const entityLabel = openedViewerEntities === 1 ? 'entity' : 'entities';
	recipientCount.textContent = `${publicKeys.length} ${keyLabel} · ${loadedViewerKeyCount} loaded · ${openedViewerEntities} ${entityLabel} opened`;
}

function updateViewerKeyControls(): void {
	const keys: string[] = [];
	for (const pair of testKeyPairs) {
		if (enabledTestKeyIds.has(pair.id) && isValidPrivateKey(pair.privateKey)) keys.push(pair.privateKey);
	}

	loadedViewerKeyCount = keys.length;
	viewer.privateKeys = keys;
	updateLoadedKeySummary();
}

function parseEncodedBytes(value: string, expectedBytes: number, label: string): Uint8Array {
	const compact = value.trim().replace(/\s+/g, '');
	const withoutPrefix = compact.replace(/^0x/i, '');
	const expectedHexLength = expectedBytes * 2;

	if (new RegExp(`^[0-9a-f]{${expectedHexLength}}$`, 'i').test(withoutPrefix)) {
		const key = new Uint8Array(expectedBytes);
		for (let i = 0; i < key.length; i++) {
			key[i] = Number.parseInt(withoutPrefix.slice(i * 2, i * 2 + 2), 16);
		}
		return key;
	}

	const base64 = compact.replace(/-/g, '+').replace(/_/g, '/');
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
		throw new Error(`${label} must be ${expectedHexLength} hex characters or base64`);
	}

	try {
		const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
		const decoded = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
		if (decoded.length !== expectedBytes) throw new Error('wrong length');
		return decoded;
	} catch {
		throw new Error(`${label} must decode to exactly ${expectedBytes} bytes`);
	}
}

function parsePublicKey(value: string): Uint8Array {
	return parseEncodedBytes(value, 1216, 'Public key');
}

function publicKeyError(value: string): string | null {
	if (!value.trim()) return null;
	try {
		parsePublicKey(value);
		return null;
	} catch (error) {
		return error instanceof Error ? error.message : 'Invalid public key';
	}
}

function publicKeyStatus(value: string): string {
	if (!value.trim()) return 'Paste a 1216-byte X-Wing public key';
	return publicKeyError(value) ?? 'Ready';
}

function bytesToBase64(data: Uint8Array): string {
	const chunkSize = 0x8000;
	let binary = '';
	for (let offset = 0; offset < data.length; offset += chunkSize) {
		binary += String.fromCharCode(...data.subarray(offset, offset + chunkSize));
	}
	return btoa(binary);
}

async function decodeRaster(bytes: Uint8Array): Promise<Raster> {
	const blob = new Blob([bytes as BlobPart]);
	if ('createImageBitmap' in globalThis) {
		const bitmap = await createImageBitmap(blob);
		return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
	}

	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => {} };
	} finally {
		URL.revokeObjectURL(url);
	}
}

function clamp01(value: number): number {
	return Math.max(0, Math.min(1, value));
}

function normaliseBox(start: { x: number; y: number }, end: { x: number; y: number }): BoundingBox {
	const x = Math.min(start.x, end.x);
	const y = Math.min(start.y, end.y);
	return {
		x: clamp01(x),
		y: clamp01(y),
		width: clamp01(Math.abs(end.x - start.x)),
		height: clamp01(Math.abs(end.y - start.y))
	};
}

function pixelRect(raster: Raster, bbox: BoundingBox): { x: number; y: number; width: number; height: number } {
	const left = Math.max(0, Math.min(raster.width - 1, Math.floor(bbox.x * raster.width)));
	const top = Math.max(0, Math.min(raster.height - 1, Math.floor(bbox.y * raster.height)));
	const right = Math.max(left + 1, Math.min(raster.width, Math.ceil((bbox.x + bbox.width) * raster.width)));
	const bottom = Math.max(top + 1, Math.min(raster.height, Math.ceil((bbox.y + bbox.height) * raster.height)));
	return { x: left, y: top, width: right - left, height: bottom - top };
}

function intersectionPieces(): IntersectionPiece[] {
	const xs = [...new Set(squares.flatMap(({ bbox }) => [bbox.x, bbox.x + bbox.width]))].sort((a, b) => a - b);
	const ys = [...new Set(squares.flatMap(({ bbox }) => [bbox.y, bbox.y + bbox.height]))].sort((a, b) => a - b);
	const pieces: IntersectionPiece[] = [];

	for (let xIndex = 0; xIndex < xs.length - 1; xIndex++) {
		for (let yIndex = 0; yIndex < ys.length - 1; yIndex++) {
			const left = xs[xIndex];
			const right = xs[xIndex + 1];
			const top = ys[yIndex];
			const bottom = ys[yIndex + 1];
			if (right <= left || bottom <= top) continue;
			const midpoint = { x: (left + right) / 2, y: (top + bottom) / 2 };
			const covering = squares.filter(({ bbox }) =>
				midpoint.x >= bbox.x && midpoint.x < bbox.x + bbox.width && midpoint.y >= bbox.y && midpoint.y < bbox.y + bbox.height
			);
			const keyIds = [...new Set(covering.map(({ keyId }) => keyId).filter(Boolean))];
			if (covering.length < 2 || keyIds.length < 2) continue;
			pieces.push({
				bbox: { x: left, y: top, width: right - left, height: bottom - top },
				squareIds: covering.map(({ id }) => id),
				keyIds
			});
		}
	}
	return pieces;
}

function drawClearThumbnail(canvas: HTMLCanvasElement, bbox: BoundingBox): void {
	if (!sourceRaster) return;
	const rect = pixelRect(sourceRaster, bbox);
	const scale = Math.min(144 / rect.width, 112 / rect.height);
	canvas.width = Math.max(1, Math.round(rect.width * scale));
	canvas.height = Math.max(1, Math.round(rect.height * scale));
	const context = canvas.getContext('2d');
	if (!context) return;
	context.drawImage(sourceRaster.source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
}

function drawMosaicRegion(
	context: CanvasRenderingContext2D,
	raster: Raster,
	sourceBbox: BoundingBox,
	target: { x: number; y: number; width: number; height: number }
): void {
	const sourceRect = pixelRect(raster, sourceBbox);
	const tinyCanvas = document.createElement('canvas');
	tinyCanvas.width = MOSAIC_COLUMNS;
	tinyCanvas.height = MOSAIC_ROWS;
	const tinyContext = tinyCanvas.getContext('2d');
	if (!tinyContext) return;
	tinyContext.imageSmoothingEnabled = false;
	tinyContext.drawImage(raster.source, sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height, 0, 0, MOSAIC_COLUMNS, MOSAIC_ROWS);
	context.save();
	context.imageSmoothingEnabled = false;
	context.drawImage(tinyCanvas, target.x, target.y, target.width, target.height);
	context.restore();
}

function drawSmiley(
	context: CanvasRenderingContext2D,
	target: { x: number; y: number; width: number; height: number }
): void {
	const diameter = Math.min(target.width, target.height) * 0.88;
	const radius = diameter / 2;
	const centreX = target.x + target.width / 2;
	const centreY = target.y + target.height / 2;

	context.save();
	context.beginPath();
	context.rect(target.x, target.y, target.width, target.height);
	context.clip();

	context.fillStyle = '#ffd60a';
	context.beginPath();
	context.arc(centreX, centreY, radius, 0, Math.PI * 2);
	context.fill();

	context.fillStyle = '#111111';
	for (const offset of [-0.19, 0.19]) {
		context.beginPath();
		context.arc(centreX + diameter * offset, centreY - diameter * 0.13, diameter * 0.055, 0, Math.PI * 2);
		context.fill();
	}

	context.strokeStyle = '#111111';
	context.lineWidth = Math.max(3, diameter * 0.055);
	context.lineCap = 'round';
	context.beginPath();
	context.arc(centreX, centreY + diameter * 0.015, diameter * 0.25, Math.PI * 0.15, Math.PI * 0.85);
	context.stroke();
	context.restore();
}

function drawRedactedRegion(
	context: CanvasRenderingContext2D,
	raster: Raster,
	sourceBbox: BoundingBox,
	target: { x: number; y: number; width: number; height: number }
): void {
	const style = redactionStyle.value as 'mosaic' | 'blackout' | 'blur' | 'emoji';
	if (style === 'blackout') {
		context.save();
		context.fillStyle = '#111111';
		context.fillRect(target.x, target.y, target.width, target.height);
		context.restore();
		return;
	}
	if (style === 'emoji') {
		drawSmiley(context, target);
		return;
	}

	const sourceRect = pixelRect(raster, sourceBbox);
	if (style === 'blur') {
		const blurRadius = Math.max(16, Math.min(target.width, target.height) * 0.18);
		const blurPadding = blurRadius * 3;
		const sourceScaleX = sourceRect.width / target.width;
		const sourceScaleY = sourceRect.height / target.height;
		const expandedSource = {
			x: Math.max(0, sourceRect.x - blurPadding * sourceScaleX),
			y: Math.max(0, sourceRect.y - blurPadding * sourceScaleY),
			right: Math.min(raster.width, sourceRect.x + sourceRect.width + blurPadding * sourceScaleX),
			bottom: Math.min(raster.height, sourceRect.y + sourceRect.height + blurPadding * sourceScaleY)
		};
		const expandedTarget = {
			x: target.x - (sourceRect.x - expandedSource.x) / sourceScaleX,
			y: target.y - (sourceRect.y - expandedSource.y) / sourceScaleY,
			width: (expandedSource.right - expandedSource.x) / sourceScaleX,
			height: (expandedSource.bottom - expandedSource.y) / sourceScaleY
		};
		context.save();
		context.beginPath();
		context.rect(target.x, target.y, target.width, target.height);
		context.clip();
		context.filter = `blur(${blurRadius}px)`;
		context.drawImage(
			raster.source,
			expandedSource.x,
			expandedSource.y,
			expandedSource.right - expandedSource.x,
			expandedSource.bottom - expandedSource.y,
			expandedTarget.x,
			expandedTarget.y,
			expandedTarget.width,
			expandedTarget.height
		);
		context.restore();
		return;
	}

	drawMosaicRegion(context, raster, sourceBbox, target);
}

function drawBoxOutline(context: CanvasRenderingContext2D, bbox: BoundingBox, width: number, height: number): void {
	context.save();
	context.strokeStyle = inkColor;
	context.lineWidth = Math.max(2, Math.round(Math.min(width, height) / 360));
	context.setLineDash([8, 5]);
	context.strokeRect(bbox.x * width, bbox.y * height, bbox.width * width, bbox.height * height);
	context.restore();
}

function drawEditor(): void {
	if (!sourceRaster) {
		editorCanvas.width = 0;
		editorCanvas.height = 0;
		return;
	}

	const { width, height } = sourceRaster;
	editorCanvas.width = width;
	editorCanvas.height = height;
	editorContext.clearRect(0, 0, width, height);
	editorContext.drawImage(sourceRaster.source, 0, 0, width, height);

	for (const square of squares) {
		drawRedactedRegion(editorContext, sourceRaster, square.bbox, {
			x: square.bbox.x * width,
			y: square.bbox.y * height,
			width: square.bbox.width * width,
			height: square.bbox.height * height
		});
	}

	for (const square of squares) {
		drawBoxOutline(editorContext, square.bbox, width, height);
	}
	if (draftSquare) drawBoxOutline(editorContext, draftSquare, width, height);
}

function canvasPoint(event: PointerEvent): { x: number; y: number } {
	const rect = editorCanvas.getBoundingClientRect();
	return {
		x: clamp01((event.clientX - rect.left) / rect.width),
		y: clamp01((event.clientY - rect.top) / rect.height)
	};
}

function renderKeyRows(): void {
	keyRows.replaceChildren();

	publicKeys.forEach((entry, index) => {
		const row = document.createElement('div');
		row.className = 'key-row';

		const header = document.createElement('div');
		header.className = 'key-row-header';
		const nameInput = document.createElement('input');
		nameInput.type = 'text';
		nameInput.className = 'key-name';
		nameInput.value = entry.name;
		nameInput.setAttribute('aria-label', `Name for key ${index + 1}`);
		nameInput.addEventListener('input', () => {
			entry.name = nameInput.value.trim() || `Recipient ${index + 1}`;
			renderSquareRows();
		});
		header.append(nameInput);

		if (publicKeys.length > 1) {
			const remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'text-button';
			remove.textContent = 'Remove';
			remove.addEventListener('click', () => {
				publicKeys = publicKeys.filter((candidate) => candidate.id !== entry.id);
				testKeyPairs = testKeyPairs.filter((candidate) => candidate.id !== entry.id);
				enabledTestKeyIds.delete(entry.id);
				for (const square of squares) {
					if (square.keyId === entry.id) square.keyId = '';
				}
				renderKeyRows();
				renderSquareRows();
				updateEncryptButton();
				updateViewerKeyControls();
				schedulePreviewEncode();
			});
			header.append(remove);
		}

		const fields = document.createElement('div');
		fields.className = 'key-fields';
		const publicLabel = document.createElement('label');
		publicLabel.textContent = 'Public key';
		const publicInput = document.createElement('input');
		publicInput.id = entry.id;
		publicInput.type = 'text';
		publicInput.autocomplete = 'off';
		publicInput.spellcheck = false;
		publicInput.placeholder = '1216-byte X-Wing public key — hex or base64';
		publicInput.value = entry.value;
		publicLabel.append(publicInput);

		const pair = testKeyPairs.find((candidate) => candidate.id === entry.id);
		const privateLabel = document.createElement('label');
		privateLabel.textContent = 'Private key';
		const privateInput = document.createElement('input');
		privateInput.type = 'password';
		privateInput.autocomplete = 'off';
		privateInput.spellcheck = false;
		privateInput.placeholder = 'Optional 32-byte private key';
		privateInput.value = pair?.privateKey ?? '';
		privateInput.setAttribute('aria-label', `${entry.name} private key`);
		privateLabel.append(privateInput);

		const previewToggle = document.createElement('label');
		previewToggle.className = 'viewer-key-toggle';
		const previewCheckbox = document.createElement('input');
		previewCheckbox.type = 'checkbox';
		previewCheckbox.checked = enabledTestKeyIds.has(entry.id) && isValidPrivateKey(pair?.privateKey ?? '');
		previewCheckbox.disabled = !isValidPrivateKey(pair?.privateKey ?? '');
		previewCheckbox.setAttribute('aria-label', `Use ${entry.name} private key for preview`);
		const previewLabel = document.createElement('span');
		previewLabel.textContent = 'Use for preview';
		previewToggle.append(previewCheckbox, previewLabel);

		publicInput.addEventListener('input', () => {
			entry.value = publicInput.value;
			const matchingPair = testKeyPairs.find((candidate) => candidate.id === entry.id);
			if (matchingPair) matchingPair.publicKey = entry.value;
			updateKeyRowStatus(row, entry.value);
			renderSquareRows();
			updateEncryptButton();
			schedulePreviewEncode();
		});

		privateInput.addEventListener('input', () => {
			const wasEmpty = !(testKeyPairs.find((candidate) => candidate.id === entry.id)?.privateKey ?? '');
			let matchingPair = testKeyPairs.find((candidate) => candidate.id === entry.id);
			if (!matchingPair) {
				matchingPair = { id: entry.id, publicKey: entry.value, privateKey: '' };
				testKeyPairs.push(matchingPair);
			}
			matchingPair.privateKey = privateInput.value.trim();
			const valid = isValidPrivateKey(matchingPair.privateKey);
			if (!valid) enabledTestKeyIds.delete(entry.id);
			else if (wasEmpty) enabledTestKeyIds.add(entry.id);
			previewCheckbox.disabled = !valid;
			previewCheckbox.checked = valid && enabledTestKeyIds.has(entry.id);
			privateInput.setAttribute('aria-invalid', String(!!matchingPair.privateKey && !valid));
			updateViewerKeyControls();
			updateKeyRowStatus(row, entry.value);
			updateNote();
		});

		previewCheckbox.addEventListener('change', () => {
			if (previewCheckbox.checked) enabledTestKeyIds.add(entry.id);
			else enabledTestKeyIds.delete(entry.id);
			updateViewerKeyControls();
			updateNote();
		});

		fields.append(publicLabel, privateLabel, previewToggle);
		row.append(header, fields);

		const keyStatus = document.createElement('p');
		keyStatus.className = 'key-status';
		row.append(keyStatus);
		const note = document.createElement('p');
		note.className = 'key-note';
		const updateNote = (): void => {
			const privateKey = testKeyPairs.find((candidate) => candidate.id === entry.id)?.privateKey ?? '';
			if (!privateKey) {
				note.textContent = 'Without the private key, you can still encrypt a region for its holder, but this preview cannot decrypt it.';
			} else if (!isValidPrivateKey(privateKey)) {
				note.textContent = 'This private key is malformed and is not being used.';
			} else if (enabledTestKeyIds.has(entry.id)) {
				note.textContent = 'This private key is loaded and its regions are revealed in the preview.';
			} else {
				note.textContent = 'This private key is available but disabled for the preview.';
			}
		};
		updateNote();
		row.append(note);
		updateKeyRowStatus(row, entry.value);
		keyRows.append(row);
	});
	updateViewerKeyControls();
}

function updateKeyRowStatus(row: HTMLDivElement, value: string): void {
	const node = row.querySelector<HTMLParagraphElement>('.key-status');
	if (!node) return;
	const error = publicKeyError(value);
	node.textContent = publicKeyStatus(value);
	node.dataset.kind = error ? 'error' : 'neutral';
}

function renderSquareRows(): void {
	squareRows.replaceChildren();
	if (squares.length === 0) {
		const empty = document.createElement('p');
		empty.className = 'hint';
		empty.textContent = 'No regions yet. Drag across the image to add one.';
		squareRows.append(empty);
		return;
	}

	for (const [index, square] of squares.entries()) {
		const row = document.createElement('div');
		row.className = 'square-row region-media';
		const thumbnail = document.createElement('canvas');
		thumbnail.className = 'region-thumb';
		thumbnail.setAttribute('aria-label', `Cleartext preview of region ${index + 1}`);
		drawClearThumbnail(thumbnail, square.bbox);

		const copy = document.createElement('div');
		copy.className = 'region-copy';
		const label = document.createElement('p');
		label.className = 'region-title';
		label.textContent = `Region ${index + 1}`;
		const meta = document.createElement('p');
		meta.className = 'region-meta';
		meta.textContent = `${Math.round(square.bbox.width * 100)}% × ${Math.round(square.bbox.height * 100)}%`;

		const select = document.createElement('select');
		select.setAttribute('aria-label', `Assign region ${index + 1} to a public key`);
		const unassigned = document.createElement('option');
		unassigned.value = '';
		unassigned.textContent = 'Assign a public key…';
		select.append(unassigned);
		publicKeys.forEach((entry) => {
			const option = document.createElement('option');
			option.value = entry.id;
			option.textContent = `${entry.name}${publicKeyError(entry.value) ? ' · not ready' : ''}`;
			option.selected = entry.id === square.keyId;
			select.append(option);
		});
		select.addEventListener('change', () => {
			square.keyId = select.value;
			updateEncryptButton();
			renderSquareRows();
			schedulePreviewEncode();
		});
		copy.append(label, meta, select);

		const remove = document.createElement('button');
		remove.type = 'button';
		remove.className = 'region-remove';
		remove.textContent = '×';
		remove.setAttribute('aria-label', `Remove region ${index + 1}`);
		remove.addEventListener('click', () => {
			squares = squares.filter((candidate) => candidate.id !== square.id);
			renderSquareRows();
			drawEditor();
			updateEncryptButton();
			schedulePreviewEncode();
		});

		row.append(thumbnail, copy, remove);
		squareRows.append(row);
	}

	const intersections = intersectionPieces();
	if (intersections.length > 0) {
		const summary = document.createElement('p');
		summary.className = 'intersection-summary';
		summary.textContent = `+${intersections.length} intersection${intersections.length === 1 ? '' : 's'}`;
		squareRows.append(summary);
	}
}

function updateEncryptButton(): void {
	const ready =
		!!sourceRaster &&
		squares.length > 0 &&
		squares.every((square) => {
			const entry = publicKeys.find((candidate) => candidate.id === square.keyId);
			return !!entry && !publicKeyError(entry.value);
		});
	encryptButton.disabled = !ready;
}

function canvasToBlob(canvasToEncode: HTMLCanvasElement, type: string): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvasToEncode.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image data'))),
			type,
			0.92
		);
	});
}

async function canvasToImageBytes(canvasToEncode: HTMLCanvasElement, format: ExportFormat): Promise<Uint8Array> {
	const output = EXPORT_FORMATS[format];
	const blob = await canvasToBlob(canvasToEncode, output.mime);
	if (blob.type !== output.mime) {
		throw new Error(`This browser cannot encode ${output.label} output`);
	}
	return new Uint8Array(await blob.arrayBuffer());
}

function renderRedactedBase(): HTMLCanvasElement {
	if (!sourceRaster) throw new Error('Upload a photo first');
	const baseCanvas = document.createElement('canvas');
	baseCanvas.width = sourceRaster.width;
	baseCanvas.height = sourceRaster.height;
	const baseContext = baseCanvas.getContext('2d');
	if (!baseContext) throw new Error('Canvas 2D rendering is unavailable');
	baseContext.drawImage(sourceRaster.source, 0, 0, sourceRaster.width, sourceRaster.height);
	for (const square of squares) {
		drawRedactedRegion(baseContext, sourceRaster, square.bbox, {
			x: square.bbox.x * sourceRaster.width,
			y: square.bbox.y * sourceRaster.height,
			width: square.bbox.width * sourceRaster.width,
			height: square.bbox.height * sourceRaster.height
		});
	}
	return baseCanvas;
}

async function cropBox(bbox: BoundingBox, format: ExportFormat): Promise<Uint8Array> {
	if (!sourceRaster) throw new Error('Upload a photo first');
	const rect = pixelRect(sourceRaster, bbox);
	const cropCanvas = document.createElement('canvas');
	cropCanvas.width = rect.width;
	cropCanvas.height = rect.height;
	const cropContext = cropCanvas.getContext('2d');
	if (!cropContext) throw new Error('Canvas 2D rendering is unavailable');
	cropContext.drawImage(
		sourceRaster.source,
		rect.x,
		rect.y,
		rect.width,
		rect.height,
		0,
		0,
		rect.width,
		rect.height
	);
	return canvasToImageBytes(cropCanvas, format);
}

async function cropSquare(square: Square, exclusions: IntersectionPiece[], format: ExportFormat): Promise<Uint8Array> {
	if (!sourceRaster) throw new Error('Upload a photo first');
	const rect = pixelRect(sourceRaster, square.bbox);
	const cropCanvas = document.createElement('canvas');
	cropCanvas.width = rect.width;
	cropCanvas.height = rect.height;
	const cropContext = cropCanvas.getContext('2d');
	if (!cropContext) throw new Error('Canvas 2D rendering is unavailable');
	cropContext.drawImage(sourceRaster.source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
	for (const piece of exclusions) {
		drawRedactedRegion(cropContext, sourceRaster, piece.bbox, {
			x: ((piece.bbox.x - square.bbox.x) / square.bbox.width) * rect.width,
			y: ((piece.bbox.y - square.bbox.y) / square.bbox.height) * rect.height,
			width: (piece.bbox.width / square.bbox.width) * rect.width,
			height: (piece.bbox.height / square.bbox.height) * rect.height
		});
	}
	return canvasToImageBytes(cropCanvas, format);
}

function downloadBytes(bytes: Uint8Array, filename: string, mime: string): void {
	const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	anchor.click();
	setTimeout(() => URL.revokeObjectURL(url), 0);
}

function clearEditorSquares(): void {
	squares = [];
	draftSquare = null;
	renderSquareRows();
	drawEditor();
	updateEncryptButton();
	schedulePreviewEncode();
}

sourceFileInput.addEventListener('change', async () => {
	const file = sourceFileInput.files?.[0];
	if (!file) return;

	try {
		const bytes = new Uint8Array(await file.arrayBuffer());
		if (isBbpContainer(bytes)) {
			viewer.src = bytes;
			sourceRaster?.close();
			sourceRaster = null;
			squares = [];
			drawEditor();
			renderSquareRows();
			sourceFileName = file.name;
			drawModeButton.disabled = true;
			setSourceSummary(`Loaded BBP file · ${file.name}`, 'success');
			setStatus(uploadStatus, 'Loaded an existing BBP image. Add matching private keys to reveal accessible entities.', 'success');
			activateWorkspace('viewer');
			return;
		}

		const nextRaster = await decodeRaster(bytes);
		sourceRaster?.close();
		sourceRaster = nextRaster;
		drawModeButton.disabled = false;
		sourceFileName = file.name;
		clearEditorSquares();
		setSourceSummary(`Loaded ${file.name}`, 'success');
		setStatus(uploadStatus, `Loaded ${file.name}. Drag across the image to add encrypted regions.`, 'success');
		activateWorkspace('create');
	} catch (error) {
		setSourceSummary('Could not load this photo', 'error');
		setStatus(uploadStatus, error instanceof Error ? error.message : 'Could not load this photo', 'error');
	}
});

resetDemoButton.addEventListener('click', () => {
	loadSeededDemo();
});

addKeyButton.addEventListener('click', () => {
	publicKeys.push({ id: `key-${keySequence++}`, name: `Recipient ${publicKeys.length + 1}`, value: '' });
	renderKeyRows();
	renderSquareRows();
	updateEncryptButton();
	schedulePreviewEncode();
});

clearSquaresButton.addEventListener('click', clearEditorSquares);

editorCanvas.addEventListener('pointerdown', (event) => {
	if (!sourceRaster) return;
	event.preventDefault();
	pointerStart = canvasPoint(event);
	draftSquare = { x: pointerStart.x, y: pointerStart.y, width: 0, height: 0 };
	editorCanvas.setPointerCapture(event.pointerId);
	drawEditor();
});

editorCanvas.addEventListener('pointermove', (event) => {
	if (!pointerStart) return;
	event.preventDefault();
	draftSquare = normaliseBox(pointerStart, canvasPoint(event));
	drawEditor();
});

function finishPointer(event: PointerEvent): void {
	if (!pointerStart) return;
	event.preventDefault();
	const completed = normaliseBox(pointerStart, canvasPoint(event));
	pointerStart = null;
	draftSquare = null;
	if (completed.width >= 0.01 && completed.height >= 0.01) {
		squares.push({
			id: `square-${squareSequence++}`,
			bbox: completed,
			keyId: publicKeys[0]?.id ?? ''
		});
		renderSquareRows();
		updateEncryptButton();
		schedulePreviewEncode();
	}
	drawEditor();
}

editorCanvas.addEventListener('pointerup', finishPointer);
editorCanvas.addEventListener('pointercancel', (event) => {
	if (!pointerStart) return;
	pointerStart = null;
	draftSquare = null;
	if (editorCanvas.hasPointerCapture(event.pointerId)) editorCanvas.releasePointerCapture(event.pointerId);
	drawEditor();
});

function schedulePreviewEncode(): void {
	if (encodeTimer !== null) window.clearTimeout(encodeTimer);
	if (encryptButton.disabled) return;
	setStatus(uploadStatus, 'Updating the in-memory BBP preview…');
	encodeTimer = window.setTimeout(() => {
		encodeTimer = null;
		encryptPhoto(false);
	}, 250);
}

async function encryptPhoto(download: boolean): Promise<void> {
	if (!sourceRaster || squares.length === 0) return;

	encryptButton.disabled = true;
	setStatus(uploadStatus, download ? 'Preparing the BBP download…' : 'Encoding the in-memory BBP preview…');
	try {
		const format = downloadFormat.value as ExportFormat;
		const output = EXPORT_FORMATS[format];
		const parsedKeys = new Map<string, Uint8Array>();
		for (const square of squares) {
			const entry = publicKeys.find((candidate) => candidate.id === square.keyId);
			if (!entry) throw new Error('Assign every region to a public key');
			if (!parsedKeys.has(entry.id)) parsedKeys.set(entry.id, parsePublicKey(entry.value));
		}

		const pieces = intersectionPieces();
		const base = await canvasToImageBytes(renderRedactedBase(), format);
		const regions = await Promise.all(
			squares.map(async (square) => ({
				bbox: square.bbox,
				epoch: 0,
				pixels: await cropSquare(square, pieces.filter(({ squareIds }) => squareIds.includes(square.id)), format),
				recipientPublicKey: parsedKeys.get(square.keyId)!
			}))
		);
		const intersections = await Promise.all(
			pieces.map(async (piece) => ({
				bbox: piece.bbox,
				pixels: await cropBox(piece.bbox, format),
				recipients: piece.keyIds.map((keyId) => ({ publicKey: parsedKeys.get(keyId)!, epoch: 0 }))
			}))
		);
		const encoded = await bbpEncodeLowLevel({ base, regions, intersections });
		const stem = sourceFileName.replace(/\.[^.]+$/, '') || 'photo';
		const filename = `${stem}.bbp.${output.extension}`;
		if (download) downloadBytes(encoded, filename, output.mime);

		viewer.src = encoded;
		setStatus(
			uploadStatus,
			download
				? `Downloaded ${filename}`
				: `Preview updated · ${squares.length} region${squares.length === 1 ? '' : 's'} · ${pieces.length} intersection${pieces.length === 1 ? '' : 's'}`,
			'success'
		);
	} catch (error) {
		setStatus(uploadStatus, error instanceof Error ? error.message : 'Could not encrypt this photo', 'error');
	} finally {
		updateEncryptButton();
	}
}

async function loadSeededDemo(): Promise<void> {
	if (demoLoading) return;
	demoLoading = true;
	resetDemoButton.disabled = true;
	resetDemoButton.textContent = 'Loading demo…';
	setStatus(uploadStatus, 'Loading the seeded photo and generating its two private seeds…');
	setSourceSummary('Loading seeded demo…');

	try {
		const response = await fetch(DEMO_IMAGE_URL);
		if (!response.ok) throw new Error('Could not load the seeded demo photo');

		const nextRaster = await decodeRaster(new Uint8Array(await response.arrayBuffer()));
		sourceRaster?.close();
		sourceRaster = nextRaster;
		drawModeButton.disabled = false;
		sourceFileName = 'protected-regions.jpg';
		setSourceSummary('Seeded demo · protected-regions.jpg', 'success');

		const generated = await Promise.all([generateKeypair(), generateKeypair()]);
		const names = ['Alice', 'Bella'];
		const entries = generated.map((pair, index) => ({
			id: `key-${keySequence++}`,
			name: names[index] ?? `Recipient ${index + 1}`,
			value: bytesToBase64(pair.publicKey)
		}));
		publicKeys = entries;
		testKeyPairs = generated.map((pair, index) => ({
			id: entries[index].id,
			publicKey: entries[index].value,
			privateKey: bytesToBase64(pair.privateKey)
		}));
		enabledTestKeyIds = new Set(testKeyPairs.map((pair) => pair.id));
		squares = DEMO_SQUARES.map((bbox, index) => ({
			id: `square-${squareSequence++}`,
			bbox: { ...bbox },
			keyId: entries[index].id
		}));

		renderKeyRows();
		renderSquareRows();
		drawEditor();
		updateEncryptButton();

		// Load both demo seeds so the comparison starts with a meaningful
		// decrypted side. Each seed can still be disabled or replaced below.
		updateViewerKeyControls();
		await encryptPhoto(false);
		activateWorkspace('viewer');
		setStatus(uploadStatus, 'The demo BBP image is loaded with both private keys enabled.', 'success');
	} catch (error) {
		setSourceSummary('Seeded demo unavailable', 'error');
		setStatus(uploadStatus, error instanceof Error ? error.message : 'Could not load the seeded demo', 'error');
	} finally {
		resetDemoButton.disabled = false;
		resetDemoButton.textContent = 'Reset demo';
		demoLoading = false;
	}
}

encryptButton.addEventListener('click', () => {
	encryptPhoto(true);
});

drawModeButton.addEventListener('click', () =>
	activateWorkspace(workspace.dataset.active === 'create' ? 'viewer' : 'create')
);

viewer.addEventListener('bbp-rendered', (event) => {
	const detail = (event as CustomEvent<{ openedEntities?: number }>).detail;
	openedViewerEntities = detail.openedEntities ?? 0;
	updateLoadedKeySummary();
});

redactionStyle.addEventListener('change', () => {
	drawEditor();
	schedulePreviewEncode();
});

downloadFormat.addEventListener('change', () => {
	schedulePreviewEncode();
});

renderKeyRows();
renderSquareRows();
updateEncryptButton();
updateViewerKeyControls();
activateWorkspace('viewer');
loadSeededDemo();
