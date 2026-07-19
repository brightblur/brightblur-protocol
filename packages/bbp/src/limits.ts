/** Defensive limits shared by conforming browser implementations. */
export const BBP_LIMITS = Object.freeze({
	containerBytes: 32 * 1024 * 1024,
	metadataBytes: 20 * 1024 * 1024,
	entities: 256,
	wrapsPerEntity: 16,
	wrapBytes: 1_193,
	candidatePrivateKeys: 32,
	unwrapAttempts: 4096,
	entityPixelBytes: 8 * 1024 * 1024,
	rasterDimension: 16_384,
	rasterPixels: 64 * 1024 * 1024
});
