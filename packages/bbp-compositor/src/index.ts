export interface NormalisedBox {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface RgbaImage {
	readonly width: number;
	readonly height: number;
	readonly data: Uint8ClampedArray;
}

export interface BbpLayer {
	readonly kind: 'region' | 'intersection';
	readonly image: RgbaImage;
	readonly bbox: NormalisedBox;
}

function assertRaster(image: RgbaImage, label: string): void {
	if (!Number.isInteger(image.width) || image.width <= 0 || !Number.isInteger(image.height) || image.height <= 0) {
		throw new Error(`${label} raster dimensions must be positive integers`);
	}
	if (!(image.data instanceof Uint8ClampedArray) || image.data.length !== image.width * image.height * 4) {
		throw new Error(`${label} raster must contain exactly width × height × 4 RGBA bytes`);
	}
}

function assertBoundingBox(bbox: NormalisedBox): void {
	const values = [bbox.x, bbox.y, bbox.width, bbox.height];
	if (
		values.some((value) => !Number.isFinite(value)) ||
		bbox.x < 0 ||
		bbox.y < 0 ||
		bbox.width <= 0 ||
		bbox.height <= 0 ||
		bbox.x + bbox.width > 1 ||
		bbox.y + bbox.height > 1
	) {
		throw new Error('BBP layer must have a finite normalised bounding box within 0–1');
	}
}

/**
 * Composite ordered, decoded BBP layers over a safe-base raster.
 *
 * Inputs are not mutated. Transparent layer pixels leave the previous pixel
 * intact; every non-transparent pixel replaces it. Later layers win, so callers
 * should supply regions first and intersections afterwards.
 */
export function compositeBbpImage(base: RgbaImage, layers: readonly BbpLayer[]): RgbaImage {
	assertRaster(base, 'base');
	const data = new Uint8ClampedArray(base.data);

	const orderedLayers = [
		...layers.filter((layer) => layer.kind === 'region'),
		...layers.filter((layer) => layer.kind === 'intersection')
	];

	for (const [index, layer] of orderedLayers.entries()) {
		assertRaster(layer.image, `layer ${index}`);
		assertBoundingBox(layer.bbox);

		const left = Math.round(layer.bbox.x * base.width);
		const top = Math.round(layer.bbox.y * base.height);
		const right = Math.round((layer.bbox.x + layer.bbox.width) * base.width);
		const bottom = Math.round((layer.bbox.y + layer.bbox.height) * base.height);
		const width = right - left;
		const height = bottom - top;
		if (width <= 0 || height <= 0) continue;

		for (let y = top; y < bottom; y++) {
			const sourceY = Math.min(layer.image.height - 1, Math.floor(((y - top) * layer.image.height) / height));
			for (let x = left; x < right; x++) {
				const sourceX = Math.min(layer.image.width - 1, Math.floor(((x - left) * layer.image.width) / width));
				const sourceOffset = (sourceY * layer.image.width + sourceX) * 4;
				const sourceAlphaByte = layer.image.data[sourceOffset + 3];
				if (sourceAlphaByte === 0) continue;

				const targetOffset = (y * base.width + x) * 4;
				if (sourceAlphaByte === 255) {
					data[targetOffset] = layer.image.data[sourceOffset];
					data[targetOffset + 1] = layer.image.data[sourceOffset + 1];
					data[targetOffset + 2] = layer.image.data[sourceOffset + 2];
					data[targetOffset + 3] = 255;
					continue;
				}

				const sourceAlpha = sourceAlphaByte / 255;
				const targetAlpha = data[targetOffset + 3] / 255;
				const outputAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha);
				for (let channel = 0; channel < 3; channel++) {
					const source = layer.image.data[sourceOffset + channel];
					const target = data[targetOffset + channel];
					data[targetOffset + channel] = Math.round(
						(source * sourceAlpha + target * targetAlpha * (1 - sourceAlpha)) / outputAlpha
					);
				}
				data[targetOffset + 3] = Math.round(outputAlpha * 255);
			}
		}
	}

	return { width: base.width, height: base.height, data };
}
