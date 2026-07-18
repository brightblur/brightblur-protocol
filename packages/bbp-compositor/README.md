# `@brightblur/bbp-compositor`

Deterministic, DOM-free RGBA composition for BBP regions and intersections.
It contains no image codecs, cryptography, key handling, canvas code, or UI.

```sh
npm install @brightblur/bbp-compositor@next
```

The current public release is an alpha published under the `next` tag.

```ts
import { compositeBbpImage } from '@brightblur/bbp-compositor';

const revealed = compositeBbpImage(safeBaseRgba, [
	{ kind: 'region', image: openedRegionRgba, bbox: openedRegion.bbox },
	{ kind: 'intersection', image: openedIntersectionRgba, bbox: openedIntersection.bbox }
]);
```

The inputs are not mutated. Bounding boxes use normalised BBP coordinates.
Layers use deterministic nearest-neighbour sampling and source-over alpha
blending. Regions are always applied before intersections; source order is
preserved within each kind.

Applications remain responsible for decoding encoded image bytes into RGBA,
painting or encoding the result, cancellation, watermarking, and resource
limits. The package is suitable for browser main threads and workers.
