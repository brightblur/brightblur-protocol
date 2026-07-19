# BBP reference site and example app

The static landing site for the BrightBlur Protocol. It builds four routes:

- `/` — protocol overview and supported carriers;
- `/demo/` — the client-only encrypt/view reference app;
- `/spec/` — an implementation-oriented guide to the format; and
- `/web-component/` — integration, API, carrier-adapter, and native viewer docs.

The canonical normative draft remains in `docs/format.md`.

From the workspace root:

```sh
pnpm --filter @brightblur/bbp-preview dev
```

To produce static output:

```sh
pnpm --filter @brightblur/bbp-preview build
```

The generated `dist/` directory can be served by any static HTTP server.

The demo page has two local workflows:

The viewer is the reusable `<bbp-viewer>` custom element from
`@brightblur/bbp-viewer`. It accepts a `Uint8Array`, `ArrayBuffer`, `Blob`, or
URL through its `src` property and private keys through either the
`privateKeys` property or a JSON `private-keys` attribute:

```html
<bbp-viewer private-keys='["base64-private-key"]'></bbp-viewer>
```

```js
viewer.src = bbpBytes;
viewer.privateKeys = [privateKeyBytes];

viewer.addEventListener('bbp-rendered', (event) => {
	console.log(event.detail.openedEntities);
});
```

The property form is preferred for real private keys because it avoids placing
key material in HTML. The example uses the property form for its key input.

On first load it also prepares a seeded demo from `public/demo/A-B-2.jpg`.
The demo has two predefined regions (`17% × 31%` and `19% × 35%`), encrypts
each region to a separate generated X-Wing keypair, loads the encrypted result
into the viewer, and leaves the viewer key empty. The two private seeds are
shown above the photo controls for local testing.

Use **Reset demo** to return to this seeded state. In the viewer, **Clear**
returns to the undeciphered safe base after a private seed has been used.

- **Preview:** load a normal image or a BBP WebP, JPEG, PNG, or HEIF image, paste a compatible 32-byte private key, and
  re-render the opened regions as the key changes. The viewer shows the
  key-opened composition above the undeciphered safe base.
- **Encrypt:** load a photo, add as many 1216-byte X-Wing public-key rows as
  needed, drag redaction boxes over the photo, assign each box to a key, and
  either download the encrypted WebP, JPEG, or PNG/JUMBF result or load it
  directly into the viewer pane. Redacted regions use a fixed 5×5 mosaic.
- **Test keys:** generate two ephemeral X-Wing keypairs in the browser. Their
  public keys populate the recipient rows and their private 32-byte seeds are
  shown for local preview testing. They are not persisted.

The encryptor intentionally uses the explicit `bbpEncodeLowLevel` API: each region has one
recipient wrap and there is no server ACL map, group ID, epoch metadata, or
uploader-account wrap. That keeps this standalone example independent of the authenticated
BrightBlur publish flow; production publishing should use
`bbpEncode` or `bbpEncodeContainer` with the uploader recovery key and, for the
container API, full group metadata.

Private keys are accepted as 64 hex characters or base64. Public keys are
accepted as 2432 hex characters or base64. Key material is held only in memory.
The web example does not export the revealed composition. HEIF is supported by
the shared carrier implementation and viewer, but the browser example does not
ship a HEIF encoder.
