# BBP implementation architecture

**Status:** reference implementation · **Audience:** people building BBP
encoders, decoders, viewers, and carrier bindings. **Companion:**
[`format.md`](./format.md).

The repository keeps the format implementation small and portable. There is no
server or product framework in the core path:

```text
application-defined safe base + original region crops
        │
        ▼
@brightblur/bbp  ── CBOR payload + encrypted entities + carrier binding
        │
        ├── ordinary image viewer → safe base
        └── opened entities → @brightblur/bbp-compositor → revealed pixels
                                      │
                                      └── @brightblur/bbp-viewer or application renderer
```

Creating the safe base is an application concern. The protocol and core
packages accept the encoded base image supplied by the producer; they do not
prescribe or perform mosaicing, blurring, removal, inpainting, fills, overlays,
or any other redaction treatment.

## Packages and apps

- `packages/crypto` contains the X-Wing and envelope primitives. It has no
  image or DOM dependency.
- `packages/bbp` defines the payload, seals entities, decodes opened entities,
  and embeds/extracts the JUMBF payload from supported carriers.
- `packages/bbp-compositor` defines the shared pixel semantics: normalised-box
  rounding, clipping, nearest-neighbour scaling, transparency, and layer order.
  It operates only on RGBA buffers and has no DOM or crypto dependency.
- `packages/bbp-viewer` is a framework-neutral custom element. It accepts
  ordinary images as well as BBP containers and re-renders when its private-key
  list changes.
- `apps/bbp-preview` is the browser reference app: redaction, recipient-key
  assignment, format selection, export, and local reveal.
- `apps/bbp-preview-macos` is the fully native macOS viewer. Swift parses the
  carrier, JUMBF, and CBOR; the shared Rust library opens envelopes; AppKit
  decodes and composites image regions. It does not embed the web component.

## Encoding

The minimal encoder call is:

```ts
import { bbpEncode } from '@brightblur/bbp';

const container = await bbpEncode({
  base: redactedImageBytes,
  regions: [
    {
      bbox: { x: 0.2, y: 0.1, width: 0.2, height: 0.3 },
      epoch: 0,
      pixels: originalCropBytes,
      recipientPublicKey,
      uploaderPublicKey
    }
  ],
  intersections: []
});
```

An intersection lists every participating recipient. All listed keys are
required to reveal it:

```ts
intersections: [{
  bbox: overlapBox,
  pixels: originalOverlapBytes,
  recipients: [
    { publicKey: groupAPublicKey, epoch: 4 },
    { publicKey: groupBPublicKey, epoch: 2 },
    { publicKey: groupCPublicKey, epoch: 7 }
  ]
}]
```

`bbpEncode` emits BBP v1. It seals each region crop under a fresh content key,
wraps that key to both supplied X-Wing public keys, shuffles the resulting
entities, CBOR-encodes the payload, and calls `embedBbpPayload`. The first wrap
is for the assigned group and the second is the uploader recovery wrap required
for a conforming published region. The base must be a supported image carrier;
the region crop bytes may use the image codec most convenient to the encoder.

The richer `bbpEncodeContainer` API also returns an aligned `entityAcls` list
for a secretless assembler. That map is deliberately outside the file format:
it lets a serving system decide which opaque entities to include without
decrypting them.

The public `bbpEncode` and `bbpEncodeContainer` functions always write BBP v1
and enforce the uploader wrap. The package also exports
`bbpEncodeLowLevel`, `bbpEncodeContainerLowLevel`, `encodeBodyLowLevel`, and
`decodeBodyLowLevel` for interoperability fixtures, negative tests, and wire
format tooling. Those functions make version or single-wrap choices explicit;
they are not an alternative publishing path. They retain the same schema and
resource validation as the public encoders and decoder.

## Decoding and composition

```ts
import { bbpDecode } from '@brightblur/bbp';

const result = await bbpDecode(containerBytes, privateKeys);
// result.baseImageBytes is the safe base.
// result.regions and result.intersections are the entities those keys opened.
// result.entityCount is the total encrypted entity count in the file.
```

The decoder extracts the CBOR payload, attempts the anonymous wraps with
the supplied private keys, decrypts the matching entity bodies, and returns
only successfully opened entities. A compositor paints each returned crop at
its sealed bounding box over the base. Intersections require every wrapped
share before they can be combined and painted.

The reference compositor is presentation-independent:

```ts
import { compositeBbpImage } from '@brightblur/bbp-compositor';

const revealed = compositeBbpImage(safeBaseRgba, [
  ...openedRegions.map((region) => ({ kind: 'region', image: region.rgba, bbox: region.bbox })),
  ...openedIntersections.map((intersection) => ({
    kind: 'intersection',
    image: intersection.rgba,
    bbox: intersection.bbox
  }))
]);
```

Callers decode the base and entity image bytes into RGBA first. The function
does not mutate its inputs. It applies regions before intersections, uses
source-over alpha, and returns a new RGBA buffer.
Applications keep ownership of cancellation, watermarking, output encoding,
object URLs, and UI state.

## Carrier adapter contract

The payload is carrier-independent. A carrier binding needs four operations:

```ts
type CarrierAdapter = {
  detect(bytes: Uint8Array): boolean;
  embed(base: Uint8Array, jumbf: Uint8Array): Uint8Array;
  extract(file: Uint8Array): Uint8Array | null;
  strip(file: Uint8Array): Uint8Array;
};
```

The current implementation keeps these operations in
`packages/bbp/src/container.ts` rather than exposing a mutable runtime
registry. To add a carrier:

1. Add a parser that validates the file structure and recognizes the carrier
   from bytes, not a filename.
2. Add an ancillary binding for the unchanged BBP JUMBF superbox.
3. Add extraction keyed by the fixed BBP UUID and `brightblur.bbp` label.
4. Add stripping that removes only the BBP binding and leaves the safe base
   valid.
5. Add round-trip tests for detection, embed, extract, and strip, including a
   base with no BBP payload.
6. Add the carrier to `BbpCarrier` and the public dispatch functions.

The reference bindings are:

| Carrier | Binding | Browser export in example |
| --- | --- | --- |
| WebP | RIFF `JUMB` ancillary chunk | Yes |
| JPEG | Framed APP11 segments | Yes |
| PNG | Private ancillary `bBPj` chunk | Yes |
| HEIF | ISO BMFF top-level `uuid` box | No encoder in web example |

## Viewer element

The viewer is intentionally framework-neutral:

```html
<bbp-viewer id="viewer"></bbp-viewer>
```

```ts
const viewer = document.querySelector('bbp-viewer');
viewer.src = containerBytes;
viewer.privateKeys = [privateKeyBytes];
```

It also accepts `src` as a URL, `Blob`, `ArrayBuffer`, or `Uint8Array`, and
private keys as strings or byte arrays. The `bbp-rendered` event reports the
number and metadata of regions opened by the current key set. A normal image
renders in both panes as an ordinary, unencrypted image.

## macOS preview

The macOS viewer is fully native SwiftUI/AppKit and uses the Rust core through
its C ABI. Build and test it from the workspace root:

```sh
pnpm build:macos-app
pnpm test:macos
```

The app reads JPEG, WebP, PNG, and HEIF carriers, parses BBP metadata in Swift,
and uses AppKit for the safe-base and revealed-region renders. The inspector
owns file selection, private keys, accessible metadata, and the masked preview.
No web view or network request is needed at runtime.

## Draft boundary

This repository is a reference for the current draft, not a claim of final
conformance. The format now documents the implemented KDF and envelope bytes,
but still needs frozen carrier and end-to-end fixtures, strict extended-WebP
output, resource-budget guidance, and an independent security audit before a
v1 standard freeze.
