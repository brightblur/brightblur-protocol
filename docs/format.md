# The BrightBlur Protocol (BBP)

**Status:** draft · **Audience:** implementers of BBP encoders, decoders and compliant viewers.

The **BrightBlur Protocol (BBP)** is a self-describing image format that shows a
**safe, redacted picture in any viewer** and reveals protected regions only to
clients that hold the right keys. It is the open, standardisable core of
BrightBlur; the commercial product (key management, serving, and the
duty-of-care application) sits on top of it.

## Normative language

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY**
are to be interpreted as described by RFC 2119 and RFC 8174 when, and only
when, they appear in capitals. This document specifies the BBP v1 draft wire
format. Security claims remain provisional until the format and its reference
implementation have completed an independent audit.

## Invariants

Three properties hold at all times. Everything below is in service of them.

1. **Additive, safe by default.** A standard image decoder that ignores unknown
   ancillary metadata renders the **safe base image and nothing else**. The
   BrightBlur payload is purely additive: removing or ignoring it always leaves
   a valid, safe image.
2. **The file never reveals what a protected box contains.** From the outside,
   a region box is opaque ciphertext. Only a held key can identify and open it;
   de-anonymisation is a capability the viewer carries, not a label in the file.
3. **The server only ever selects opaque boxes; it never decrypts.** Encoding is
   client-side. A server or assembler stores opaque boxes and chooses which to
   package without seeing plaintext regions.

BBP specifies the safe base as an outcome, not a redaction algorithm. The
protocol does not prescribe pixelation, mosaicing, blurring, removal,
inpainting, solid fills, overlays, or any other visual treatment. A producer
MAY use any treatment appropriate to its application, but it is responsible
for deciding whether the resulting base is safe for unconditional
distribution. BBP cannot determine or certify that safety.

## Design stance: friendly networks, not hostile ones

BBP is designed for cooperating networks that preserve ancillary metadata.
This differs from P3, whose engineering goal was to survive a hostile photo
host that recompressed images and stripped metadata by hiding its secret inside
JPEG coefficients.

If a host strips BBP metadata, the resulting copy contains only the safe base.
Reveal capability is lost, but protected pixels are not exposed. BBP therefore
does not attempt to survive recompression or metadata scrubbing. A future mode
for hostile hosts would be a separate protocol problem.

## 1. Motivation and prior art

BrightBlur inverts the default of photo sharing: a shared photo is redacted by
default, and access to each protected region is governed independently.

The primitive of a safe public render plus an encrypted secret recombined on
the client is not new. P3 (Ra, Govindan, and Ortega, NSDI 2013) split a JPEG
into a low-information public part and an AES-encrypted secret part.
Cryptagram explored related ideas. BBP does not claim that primitive.

What is new here — the delta P3 never reaches — is the combination of:

| Axis | P3 / Cryptagram (2013) | BrightBlur |
| --- | --- | --- |
| Granularity | Whole image, one secret, one key | **Per-region**, N independent boxes |
| Visibility | All-or-nothing per image | **Per-recipient differential** — same file, different reveals per viewer |
| Public part | DCT-thresholded, uninformative residual | Application-defined safe render — a deliberately shareable artifact |
| Storage | Split across hosts | **Self-contained** single file |
| Host model | Survive an *adversarial* recompressing host (Facebook) | **Be** the host; no recompression-survival needed |
| Keys | One symmetric secret, uploader-held | **Multi-recipient, anonymous, PQ-hybrid** wraps |
| Control | Uploader-controlled | **Per-region grants** governed by the application layer |

If BrightBlur later needs files to survive a third-party recompressing service,
P3 and Cryptagram's DCT-coefficient techniques are the relevant prior art.

## 2. Goals and non-goals

**Goals.** Implementable from this document; safe rendering in ordinary image
viewers; per-region, per-recipient reveal; client-side encryption; portable,
self-contained files; and post-quantum-hybrid confidentiality.

**Non-goals.** Surviving lossy recompression by a third-party host; hiding the
scene; revoking files already distributed; and whole-image encryption. The
last of these may be provided by a product layer above BBP.

## 3. Container structure

A BBP file is a valid ordinary image whose visible pixels are the safe base. It
also carries one BBP JUMBF superbox. Removing that superbox MUST leave a valid
image with the same visible base.

### 3.1 JUMBF superbox

BBP v1 uses the fixed content-type UUID
`6262702d-4242-5031-9c1d-4e7aa5330001` and label `brightblur.bbp`. The box is:

```text
jumb                         JUMBF superbox
├── jumd                     description box
│   └── UUID || 0x03 || "brightblur.bbp" || 0x00
└── cbor                     raw Payload bytes from §4
```

All ISO box lengths are unsigned 32-bit big-endian lengths including the
eight-byte box header. A decoder MUST require the UUID. It SHOULD also require
the label; the reference decoder currently treats the UUID as authoritative.
An unrelated JUMBF box MUST NOT be interpreted as BBP or removed by `strip`.

### 3.2 Carrier bindings

The same complete JUMBF superbox is bound to each supported carrier:

| Carrier | BBP v1 binding |
| --- | --- |
| WebP | RIFF ancillary chunk with FourCC `JUMB` |
| JPEG | One or more `APP11` (`0xFFEB`) segments using the framing below |
| PNG | Private ancillary chunk `bBPj`, immediately before `IEND` |
| HEIF | Top-level `uuid` box whose user type is the BBP UUID, followed by the JUMBF superbox |

JPEG payloads are divided into fragments small enough for an APP11 segment.
Each segment payload is:

```text
"BBPJ" || 0x01 || sequence:u16be || count:u16be || fragment
```

`sequence` is zero-based. All fragments MUST carry the same non-zero `count`,
every sequence from zero to `count - 1` MUST occur exactly once, and fragments
MUST be concatenated in sequence order before parsing the JUMBF box.

The PNG chunk CRC covers the chunk type and data according to the PNG
specification. The HEIF decoder MAY also accept a direct top-level `jumb` box
for interoperability. The reference WebP writer appends `JUMB` to simple WebP
files; strict WebP grammar requires promotion to extended WebP (`VP8X`), which
remains an open conformance item even though common decoders preserve the safe
render.

Carrier detection MUST inspect bytes, not filenames or MIME headers. Encoders
MUST preserve unrelated metadata. Strippers MUST remove only a BBP box that
passes the UUID and payload checks.

To make BBP-capable files easier for people and applications to distinguish,
an implementation MAY insert `.bbp` immediately before the carrier's normal
file extension, for example `filename.bbp.jpg`. This filename convention is
informative only. Decoders MUST NOT require the suffix, and its presence MUST
NOT be treated as evidence that a file contains a valid BBP payload.

## 4. Payload encoding

The JUMBF `cbor` box contains one deterministic CBOR value as defined by RFC
8949.

### 4.1 Top-level payload

```text
Payload = {
  v:        uint,
  entities: [ Entity, ... ]
}
```

For this draft, `v` MUST be `1`. A decoder that does not support the declared
version MUST NOT attempt to decrypt or render its entities. Entity order carries
no meaning. Producers MUST cryptographically shuffle the array after sealing
all entities; they MUST NOT use entity position to encode identity, ownership,
or draw order.

BBP v1 does not add padding or decoy entities. The safe base already exposes
the number and approximate geometry of protected regions. The outer `kind`
field additionally reveals whether an entity is a region or an intersection.

### 4.2 Deterministic CBOR profile

Producers MUST use definite-length strings, arrays, and maps. Integer and
length heads MUST use their shortest representation. Map keys are text strings
ordered by their encoded key bytes: shorter encoded keys first, then
lexicographically. Non-integer coordinates are encoded as IEEE 754 binary64.
Duplicate map keys, invalid UTF-8, trailing bytes, indefinite-length values,
and non-shortest integer heads are invalid.

For compatibility with pre-canonical BBP drafts, decoders MAY accept map keys
in non-canonical order. They MUST still reject duplicate keys. Because entity
bodies are encrypted, old map ordering cannot be corrected by a secretless
server.

The reference decoder applies practical limits of 20 MiB per CBOR input or
string, 10,000 items per collection, and 64 nested levels. Other decoders MAY
choose different limits, but MUST bound memory, nesting, and entity count.

## 5. Entities and body plaintext

### 5.1 Outer entity

```text
Entity = {
  kind:  "region" | "intersection",
  body:  bytes,
  wraps: [ bytes, ... ]
}
```

`body` is the content envelope from §6.2. Each `wraps` item is a recipient
envelope from §6.3. The outer entity contains no identity, key identifier,
bounding box, epoch, or recipient hint.

A published `region` entity MUST contain exactly two wraps in this order:

1. the tagged group key;
2. the uploader account key.

The low-level reference API can emit one-wrap region fixtures, but those are not
conforming published BBP v1 entities. An `intersection` MUST contain at least
two wraps. Each wrap releases one share to one participating group. Wrap order
MUST match the `epochs` order in the decrypted body.

### 5.2 Decrypted body

Successful region decryption yields deterministic CBOR:

```text
RegionBody = {
  bbox: {
    x:      number,
    y:      number,
    width:  number,
    height: number
  },
  epoch:     uint,
  pixels:    bytes,
	baseHash:  bytes,
  landmarks: bytes?
}
```

Successful intersection decryption yields:

```text
IntersectionBody = {
  bbox: {
    x:      number,
    y:      number,
    width:  number,
    height: number
  },
  epochs: [ uint, uint, ... ],
  pixels: bytes
	baseHash: bytes
}
```

Bounding-box values are fractions of the decoded base dimensions. The origin is
the top-left of the displayed image; `x` increases rightwards and `y` downwards.
`x` and `y` MUST be in `[0, 1)`, `width` and `height` MUST be positive, and
`x + width` and `y + height` MUST be at most `1`. A viewer SHOULD reject an
invalid body rather than extrapolate outside the base.

`pixels` is one complete encoded raster image for the region. It MAY use any
image codec the viewer supports and is scaled to `bbox` during composition.
`landmarks` is opaque detector metadata; viewers MUST NOT require it. `epoch`
identifies a region's group-key generation. For an intersection, `epochs`
contains one generation for each wrap in the same order. These values are
informational and grant no authority by themselves.

`baseHash` MUST be the 32-byte SHA-256 digest of the complete carrier after its
BBP binding has been removed and any required carrier normalisation has been
applied. A decoder MUST compare the authenticated value with the digest of the
safe base it will render, and MUST NOT paint an entity when they differ. This
prevents valid encrypted entities from being transplanted onto another image.

### 5.3 Intersection key

An N-party intersection body is encrypted under:

```text
K = share[0] XOR share[1] XOR ... XOR share[N - 1]
```

`N` MUST be at least two. Every share is an independent uniformly random
32-byte value and is wrapped to one participating group. A viewer MUST open
every wrap before deriving `K`, and MUST erase all shares and `K` after use.

### 5.4 Intersection geometry and arity

BBP v1 intersections are N-party entities. The format does not discover
overlaps or derive intersection geometry: an encoder supplies each intersection
crop, bounding box, and participating recipient list explicitly.

An encoder SHOULD partition overlapping protected regions by exact membership.
For regions A, B, and C, pixels covered only by A and B belong to a two-party
intersection for A and B. Pixels covered by all three belong to a three-party
intersection for A, B, and C. Triple-covered pixels MUST NOT be included in a
two-party crop, because that would allow holders of only A and B to reveal
pixels also protected by C.

The geometric intersection of two rectangular regions is one rectangle or is
empty. After pixels covered by additional regions are excluded, however, a
pair's exact-membership area can split into multiple disconnected pieces. Each
piece SHOULD be encoded as a separate intersection entity. Pixels inside its
rectangular crop that belong to other membership layers MAY require masking,
transparency, or another safe treatment. The crop MUST NOT reveal pixels
outside the entity's exact participant set. Multiple intersection entities MAY
therefore refer to the same pair of groups. Entity array order still carries no
meaning.

Intersection arity is the number of wraps and MUST equal the number of `epochs`.
No separate arity field is required.

## 6. Cryptography

### 6.1 BBP v1 crypto profile

BBP v1 pins X-Wing to **`xwing-draft08`**. This is a wire-level profile, not an
alias for whichever draft a dependency currently exposes. It fixes the X-Wing
key expansion, ML-KEM-768/X25519 ordering, SHA3-256 combiner inputs and label,
and these byte lengths:

| Value | Length |
| --- | ---: |
| Public key | 1216 bytes |
| Private seed | 32 bytes |
| Encapsulation randomness | 64 bytes |
| Ciphertext | 1120 bytes |
| Shared secret | 32 bytes |

Implementations MUST NOT silently substitute another X-Wing profile. The
committed known-answer vectors are in
`packages/crypto/src/fixtures/xwing-kat.json`. A future X-Wing draft or final
standard requires a new BBP payload version or an explicit profile field.

### 6.2 Content encryption

Every region entity uses a fresh, uniformly random 32-byte data-encryption key
(`DEK`). Entity bodies and wrapped key material use XSalsa20-Poly1305 with a
fresh 24-byte nonce:

```text
content-envelope = nonce[24] || ciphertext[plaintext length] || tag[16]
```

There is no additional authenticated data in BBP v1. A nonce MUST NOT repeat
under the same key. An authentication failure means that the content did not
open and MUST NOT produce pixels or metadata.

### 6.3 Wrap envelope

Each recipient wrap performs a fresh X-Wing encapsulation. Let `ss` be the
32-byte X-Wing shared secret and `ct` its 1120-byte ciphertext. Derive:

```text
KEK = HKDF-SHA-256(
  IKM  = ss,
  salt = ct,
  info = "brightblur-xwing-wrap-v1",
  L    = 32
)
```

The wrapped plaintext is a 32-byte DEK or intersection share. BBP defines two
envelope encodings:

```text
0x01 || ct[1120] || nonce[24] || ciphertext || tag[16]

0x02 || trial_nonce[16] || trial_tag[16] ||
        ct[1120] || nonce[24] || ciphertext || tag[16]
```

Version `0x02` adds an optional rejection hint. Derive `trial_key` with the same
HKDF inputs but info `"brightblur-xwing-trial-v1"`, then compute:

```text
trial_tag = first16(HMAC-SHA-256(
  trial_key,
  "brightblur-trial" || trial_nonce
))
```

The trial nonce MUST be random for every envelope. The comparison MUST be
constant-time. A trial-tag match is only an optimisation; successful
XSalsa20-Poly1305 authentication remains the authority for whether a key opens
the wrap.

Wraps carry no recipient ID, public-key fingerprint, or stable hint. Viewers
trial-decrypt candidate private keys. Encoders MUST create a fresh X-Wing
encapsulation for every recipient of every entity; reusing `ct` would create a
linkability tag.

The X-Wing ciphertext is bound into both HKDF derivations as the salt. The
current construction and its recipient-anonymity and robustness claims still
require independent cryptographic review; conformance to these bytes is not a
substitute for that audit.

## 7. Threat model and honest limits

- **The safe base is the privacy floor.** It reveals bodies, setting, protected
  region count, approximate geometry, and arrangement. BBP protects the sealed
  crops and metadata, not the existence of the photograph.
- **Only protected regions are protected.** Content left in the clear base
  remains visible. The choice and adequacy of mosaicing, blurring, removal,
  overlays, or any other safe-base treatment are producer responsibilities
  outside this wire format.
- **Downloaded files are frozen grants.** Anyone holding a file and a matching
  private key can continue opening its entities. Revocation affects future
  files or future server assembly, not copies already distributed.
- **Payload stripping is availability loss.** A host that removes the BBP box
  destroys reveal capability but leaves the safe base. BBP v1 does not survive
  lossy recompression, transcoding, or metadata scrubbing.
- **Traffic and key-management privacy are out of scope.** The format does not
  hide who fetched a file, how keys were delivered, or which keys exist on a
  device.
- **Resource exhaustion is in scope for decoders.** Parsers MUST place limits on
  carrier sizes, box lengths, CBOR nesting, entity counts, crop sizes, and trial
  decryptions before processing untrusted files.

## 8. Access and key management (product layer)

The file defines wraps, not accounts, groups, recovery, synchronisation, or key
delivery. Those are product concerns.

A conforming published region has two wraps: one to the assigned group's current
public key and one to the uploader's account public key. This lets the uploader
open regions in their own image without receiving the assigned group's reusable
private key. Candidate-key scoping MAY be supplied privately to a viewer,
but MUST NOT be encoded as a stable recipient hint in the BBP file.

A secretless server MAY omit opaque entities when assembling future downloads.
This supports forward-looking subject veto without decryption. Cutting access
to a previously distributed entity requires changing key availability or
encrypting a new entity; it cannot recall an existing file.

## 9. Rendering and composition

An ordinary image viewer renders the safe base and ignores BBP metadata.

A BBP viewer:

1. decodes and paints the safe base;
2. trial-opens each region entity and paints every successful region crop;
3. opens an intersection only when every wrapped share is available;
4. paints successful intersections after all regions.

For each region, destination pixels are:

```text
left   = bbox.x      * base_width
top    = bbox.y      * base_height
width  = bbox.width  * base_width
height = bbox.height * base_height
```

The crop is scaled to that rectangle and composited with normal source-over
alpha blending. Everything that cannot be opened remains the corresponding
safe-base pixels. Entity array order MUST NOT change the region-before-
intersection rule.

## 10. Reference implementation and carrier adapters

The repository provides:

1. `packages/crypto` — the shared Rust/WASM and native cryptographic core;
2. `packages/bbp` — CBOR, entity, encoder, decoder, and carrier bindings;
3. `packages/bbp-compositor` — deterministic, DOM-free RGBA composition;
4. `packages/bbp-viewer` — the framework-neutral `<bbp-viewer>` element;
5. `apps/bbp-preview` — the browser encoder/viewer demonstration;
6. `apps/bbp-preview-macos` — the native macOS reference viewer.

Encoding is: create the safe base, encode original crops, seal each body, wrap
its key material, shuffle entities, encode deterministic CBOR, build JUMBF, and
bind it to the carrier. A server MAY select already-sealed entities without
holding a private key.

### Carrier adapter contract

```ts
type CarrierAdapter = {
  detect(bytes: Uint8Array): boolean;
  embed(base: Uint8Array, jumbf: Uint8Array): Uint8Array;
  extract(file: Uint8Array): Uint8Array | null;
  strip(file: Uint8Array): Uint8Array;
};
```

`detect` recognises structure from bytes. `embed` adds the unchanged JUMBF
superbox at an ancillary location. `extract` returns the CBOR payload only for
the BBP UUID. `strip` removes only that BBP binding and preserves a decodable
safe base. A new adapter needs positive and negative detection tests plus
embed/extract/strip round trips, including files containing unrelated metadata.

## 11. Decoder behaviour and errors

Decoders process untrusted input in this order:

1. identify and structurally validate the carrier;
2. locate a BBP binding and validate its framing and UUID;
3. parse one complete deterministic CBOR payload;
4. verify that the payload version is supported;
5. validate the outer entity shape;
6. trial-open wraps and authenticate bodies;
7. validate decrypted body fields before composition.

No BBP binding means “ordinary image”, not a BBP error. A malformed claimed BBP
binding, invalid CBOR, unsupported version, or invalid outer schema MUST fail
the BBP decode without replacing the safe base. Failure to open a wrap is an
expected recipient mismatch: the viewer MUST skip that entity and continue.
An unknown entity `kind` SHOULD be skipped so a future additive kind does not
prevent rendering known entities. A body that authenticates but has an invalid
schema MUST be rejected and MUST NOT be painted.

Errors shown to users SHOULD distinguish “ordinary image”, “unsupported BBP
version”, “malformed BBP metadata”, and “no supplied key opened this region”.
They MUST NOT reveal which candidate key failed decapsulation or authentication.

## 12. Conformance requirements

A BBP v1 producer conforms when it:

- emits a valid JPEG, WebP, PNG, or HEIF safe base;
- uses the UUID, JUMBF shape, carrier binding, CBOR profile, and payload schema
  in this document;
- emits two correctly ordered wraps per published region and at least two
  correctly ordered wraps per intersection;
- uses fresh randomness for every DEK, key share, X-Wing encapsulation, content
  nonce, and optional trial nonce;
- shuffles entities without encoding identity in their order; and
- produces a file whose BBP metadata can be stripped without changing the
  visible safe base.

A BBP v1 viewer conforms when it:

- safely renders ordinary files and the safe base of BBP files;
- supports `xwing-draft08` and both wrap-envelope versions;
- authenticates wraps and bodies before exposing metadata or pixels;
- paints regions before intersections in normalised top-left coordinates;
- ignores inaccessible entities without treating them as corruption; and
- bounds all parsing and trial-decryption work on untrusted input.

The X-Wing vectors in `packages/crypto/src/fixtures/xwing-kat.json` are the
current crypto interoperability vectors. Full carrier and end-to-end fixtures
remain to be frozen before the draft becomes a final v1 specification.

## 13. Versioning and open work

`Payload.v` versions the whole payload and its implied crypto profile. Changes
to required fields, envelope semantics, coordinate interpretation, or X-Wing
profile require a new payload version unless an explicitly optional field is
sufficient. Readers MAY continue supporting older versions; writers MUST emit
only a version they implement exactly.

Before a final v1 freeze, the project still needs:

- independent review of recipient anonymity, robustness, and the complete
  envelope construction;
- frozen carrier and end-to-end conformance fixtures;
- strict simple-WebP to extended-WebP promotion;
- a documented group-photo size and trial-decryption budget; and
- a decision on serverless invite-link key handover, which remains a product
  protocol and MUST NOT alter the BBP recipient-hiding invariant.

## 14. References

### Normative

- [RFC 2119: Key words for use in RFCs to Indicate Requirement
  Levels](https://www.rfc-editor.org/rfc/rfc2119)
- [RFC 8174: Ambiguity of Uppercase vs Lowercase in RFC 2119 Key
  Words](https://www.rfc-editor.org/rfc/rfc8174)
- [RFC 8949: Concise Binary Object Representation
  (CBOR)](https://www.rfc-editor.org/rfc/rfc8949)
- [ISO/IEC 19566-5:2023: JPEG Universal Metadata Box Format
  (JUMBF)](https://www.iso.org/standard/84635.html)
- [X-Wing draft 08](https://datatracker.ietf.org/doc/html/draft-connolly-cfrg-xwing-kem-08)

### Informative

- Ra, Govindan, and Ortega, “P3: Toward Privacy-Preserving Photo Sharing”,
  NSDI 2013.
- Grubbs, Maram, and Paterson, “Anonymous, Robust Post-Quantum Public Key
  Encryption”, EUROCRYPT 2022.
