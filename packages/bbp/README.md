# `@brightblur/bbp`

TypeScript reference implementation of the BrightBlur Protocol. It encodes
and decodes the BBP payload and binds it to WebP, JPEG, PNG, and HEIF carriers.

```sh
npm install @brightblur/bbp@next
```

The current public release is an alpha published under the `next` tag. The
Rust/WASM cryptographic core is installed as a dependency.

The format specification lives at [protocol.brightblur.app](https://protocol.brightblur.app/).
BBP v1 currently uses the `xwing-draft08` cryptographic profile.
