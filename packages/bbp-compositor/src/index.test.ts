import { describe, expect, it } from 'vite-plus/test';
import { compositeBbpImage, type RgbaImage } from './index';

function raster(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let offset = 0; offset < data.length; offset += 4) data.set(rgba, offset);
	return { width, height, data };
}

function pixel(image: RgbaImage, x: number, y: number): number[] {
	const offset = (y * image.width + x) * 4;
	return Array.from(image.data.slice(offset, offset + 4));
}

describe('compositeBbpImage', () => {
	it('composites normalised layers without mutating the safe base', () => {
		const base = raster(4, 4, [0, 0, 0, 255]);
		const original = new Uint8ClampedArray(base.data);
		const result = compositeBbpImage(base, [
			{ kind: 'region', image: raster(2, 2, [255, 0, 0, 255]), bbox: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } }
		]);

		expect(pixel(result, 1, 1)).toEqual([255, 0, 0, 255]);
		expect(pixel(result, 2, 2)).toEqual([255, 0, 0, 255]);
		expect(pixel(result, 0, 0)).toEqual([0, 0, 0, 255]);
		expect(base.data).toEqual(original);
		expect(result.data.buffer).not.toBe(base.data.buffer);
	});

	it('rounds near and far edges independently so adjacent regions have no gap', () => {
		const result = compositeBbpImage(raster(3, 1, [0, 0, 0, 255]), [
			{ kind: 'region', image: raster(1, 1, [255, 0, 0, 255]), bbox: { x: 0, y: 0, width: 0.5, height: 1 } },
			{ kind: 'region', image: raster(1, 1, [0, 0, 255, 255]), bbox: { x: 0.5, y: 0, width: 0.5, height: 1 } }
		]);

		expect(pixel(result, 0, 0)).toEqual([255, 0, 0, 255]);
		expect(pixel(result, 1, 0)).toEqual([255, 0, 0, 255]);
		expect(pixel(result, 2, 0)).toEqual([0, 0, 255, 255]);
	});

	it('preserves lower layers beneath transparent pixels and applies later layers last', () => {
		const transparent = raster(2, 1, [0, 0, 255, 255]);
		transparent.data[3] = 0;
		const result = compositeBbpImage(raster(2, 1, [0, 0, 0, 255]), [
			{ kind: 'region', image: raster(1, 1, [255, 0, 0, 255]), bbox: { x: 0, y: 0, width: 1, height: 1 } },
			{ kind: 'intersection', image: transparent, bbox: { x: 0, y: 0, width: 1, height: 1 } }
		]);

		expect(pixel(result, 0, 0)).toEqual([255, 0, 0, 255]);
		expect(pixel(result, 1, 0)).toEqual([0, 0, 255, 255]);
	});

	it('uses source-over alpha blending for partially transparent pixels', () => {
		const result = compositeBbpImage(raster(1, 1, [100, 0, 0, 255]), [
			{ kind: 'region', image: raster(1, 1, [0, 0, 100, 128]), bbox: { x: 0, y: 0, width: 1, height: 1 } }
		]);

		expect(pixel(result, 0, 0)).toEqual([50, 0, 50, 255]);
	});

	it('renders intersections after regions regardless of input order', () => {
		const result = compositeBbpImage(raster(1, 1, [0, 0, 0, 255]), [
			{ kind: 'intersection', image: raster(1, 1, [0, 0, 255, 255]), bbox: { x: 0, y: 0, width: 1, height: 1 } },
			{ kind: 'region', image: raster(1, 1, [255, 0, 0, 255]), bbox: { x: 0, y: 0, width: 1, height: 1 } }
		]);

		expect(pixel(result, 0, 0)).toEqual([0, 0, 255, 255]);
	});

	it('rejects malformed rasters and non-normalised boxes', () => {
		expect(() => compositeBbpImage({ width: 2, height: 2, data: new Uint8ClampedArray(3) }, [])).toThrow(
			'base raster'
		);
		expect(() =>
			compositeBbpImage(raster(2, 2, [0, 0, 0, 255]), [
				{ kind: 'region', image: raster(1, 1, [255, 0, 0, 255]), bbox: { x: -0.1, y: 0, width: 1, height: 1 } }
			])
		).toThrow('normalised bounding box');
	});
});
