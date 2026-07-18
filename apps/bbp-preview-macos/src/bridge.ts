import { detectBbpCarrier, isBbpContainer } from '@brightblur/bbp';
import '@brightblur/bbp-viewer';

declare global {
	interface Window {
		webkit?: {
			messageHandlers?: {
				bbpState?: { postMessage: (message: BridgeState) => void };
			};
		};
		bbpPreview: {
			setImage: (base64: string) => void;
			setPrivateKeys: (keys: readonly string[]) => void;
		};
	}
}

type Viewer = HTMLElement & {
	src: Uint8Array | null;
	privateKeys: readonly string[];
};

type BridgeState = {
	kind: 'bbp' | 'normal' | 'error';
	message?: string;
	version?: number;
	openedEntities?: number;
	entityCount?: number;
	entities?: Array<{ kind: string; bbox: { x: number; y: number; width: number; height: number }; epoch: number }>;
};

const mainView = document.querySelector<HTMLDivElement>('#mainView')!;
const maskedView = document.querySelector<HTMLDivElement>('#maskedView')!;
const mainViewer = document.querySelector<Viewer>('#mainViewer')!;
const maskedViewer = document.querySelector<Viewer>('#maskedViewer')!;
const mainImage = document.querySelector<HTMLImageElement>('#mainImage')!;
const maskedImage = document.querySelector<HTMLImageElement>('#maskedImage')!;
const role = new URLSearchParams(location.search).get('role') === 'masked' ? 'masked' : 'main';

let sourceBytes: Uint8Array | null = null;
let privateKeys: readonly string[] = [];
let mainImageURL = '';
let maskedImageURL = '';

document.body.dataset.role = role;

function post(state: BridgeState): void {
	window.webkit?.messageHandlers?.bbpState?.postMessage(state);
}

function bytesFromBase64(value: string): Uint8Array {
	return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function setImageVisibility(isBbp: boolean): void {
	mainViewer.hidden = !isBbp;
	maskedViewer.hidden = !isBbp;
	mainImage.hidden = isBbp;
	maskedImage.hidden = isBbp;
}

function setNormalImage(bytes: Uint8Array): void {
	const carrier = detectBbpCarrier(bytes);
	const mimeType =
		carrier === 'jpeg'
			? 'image/jpeg'
			: carrier === 'png'
				? 'image/png'
				: carrier === 'webp'
					? 'image/webp'
					: carrier === 'heif'
						? 'image/heif'
						: 'application/octet-stream';
	const blob = new Blob([bytes as BlobPart], { type: mimeType });
	if (mainImageURL) URL.revokeObjectURL(mainImageURL);
	if (maskedImageURL) URL.revokeObjectURL(maskedImageURL);
	mainImageURL = URL.createObjectURL(blob);
	maskedImageURL = URL.createObjectURL(blob);
	mainImage.src = mainImageURL;
	maskedImage.src = maskedImageURL;
	setImageVisibility(false);
	post({ kind: 'normal', message: 'Plain image loaded' });
}

function setBBPImage(bytes: Uint8Array): void {
	setImageVisibility(true);
	mainViewer.src = bytes;
	maskedViewer.src = bytes;
	maskedViewer.privateKeys = [];
	mainViewer.privateKeys = privateKeys;
}

function setImage(base64: string): void {
	try {
		sourceBytes = bytesFromBase64(base64);
		if (isBbpContainer(sourceBytes)) setBBPImage(sourceBytes);
		else setNormalImage(sourceBytes);
	} catch (error) {
		post({ kind: 'error', message: error instanceof Error ? error.message : 'Could not load image' });
	}
}

function setPrivateKeys(keys: readonly string[]): void {
	privateKeys = [...keys];
	if (sourceBytes && isBbpContainer(sourceBytes)) mainViewer.privateKeys = privateKeys;
}

mainViewer.addEventListener('bbp-rendered', (event) => {
	const detail = (event as CustomEvent<BridgeState>).detail;
	post({ kind: 'bbp', ...detail });
});

mainViewer.addEventListener('bbp-error', (event) => {
	const detail = (event as CustomEvent<{ error?: Error }>).detail;
	post({ kind: 'error', message: detail.error?.message ?? 'Could not render BBP image' });
});

window.bbpPreview = { setImage, setPrivateKeys };
mainView.hidden = role !== 'main';
maskedView.hidden = role !== 'masked';
