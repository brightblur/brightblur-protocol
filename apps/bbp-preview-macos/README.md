# BBP Preview for macOS

Native SwiftUI/AppKit preview for normal images and BBP WebP, JPEG, PNG, and
HEIF containers. The application does not embed WebKit or the web viewer. It
loads image data through AppKit, parses the BBP carrier and JUMBF metadata in
Swift, and uses the shared Rust crypto core for X-Wing, Argon2id, and secretbox
decryption.

Build the bridge bundle and the macOS app from the workspace root:

```sh
pnpm build:macos-app
pnpm test:macos
```

The open panel accepts regular image files and `.bbp`/BBP image files. Plain
images show no encrypted-region metadata. BBP files expose the outer entity
metadata immediately, and matching 32-byte private keys reveal the protected
regions in the native preview.
