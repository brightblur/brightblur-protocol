# `@brightblur/bbp-viewer`

Framework-neutral `<bbp-viewer>` custom element for rendering BBP images.

## Install

```sh
npm install @brightblur/bbp-viewer@next
```

The current public release is an alpha published under the `next` tag.

## Sources

Import the package once to register the custom element. A same-origin, CDN, S3,
or presigned URL can then be supplied through `src`:

```html
<bbp-viewer src="https://cdn.example/photos/example.bbp.jpg"></bbp-viewer>

<script type="module">
  import '@brightblur/bbp-viewer';
</script>
```

Cross-origin URLs must allow the page origin through CORS. For an HTML `File`,
`Blob`, `ArrayBuffer`, or `Uint8Array`, assign the JavaScript property instead:

```html
<input id="file" type="file" accept="image/*" />
<bbp-viewer id="viewer"></bbp-viewer>

<script type="module">
  import '@brightblur/bbp-viewer';

  const input = document.querySelector('#file');
  const viewer = document.querySelector('#viewer');

  input.addEventListener('change', () => {
    viewer.src = input.files?.[0] ?? null;
  });
</script>
```

## Private keys

Register keys once for every current and future viewer created by the same
package instance:

```ts
import {
  clearBbpViewerPrivateKeys,
  setBbpViewerPrivateKeys
} from '@brightblur/bbp-viewer';

setBbpViewerPrivateKeys([privateKey]);

// Remove the page-wide keys and update all shared viewers.
clearBbpViewerPrivateKeys();
```

An explicit instance property overrides the shared keyring for that viewer:

```ts
const viewer = document.querySelector('bbp-viewer');

viewer.privateKeys = [differentPrivateKey];
viewer.useSharedPrivateKeys(); // Return to the page-wide keyring.
```

Private keys may also be supplied through the `private-keys` JSON attribute for
simple demos. Prefer the property or shared-keyring APIs in real applications so
key material is not exposed in the DOM.

## Presentation

By default the component shows only the image recomposed with available keys.
Add `compare` to place it beside the undeciphered safe base in a draggable
comparison slider, or use `mask-only` to show only the safe base. The
`reveal-only` attribute remains as an explicit spelling of the default mode.

```html
<bbp-viewer src="/photo.bbp.jpg"></bbp-viewer>
<bbp-viewer src="/photo.bbp.jpg" compare></bbp-viewer>
```
