# Publishing and hosting

## npm packages

The public packages are:

- `@brightblur/bbp`
- `@brightblur/bbp-compositor`
- `@brightblur/crypto`
- `@brightblur/bbp-viewer`

Build the Rust/WASM artefact and all four package bundles from the repository
root:

```sh
pnpm build:packages
pnpm test:release
```

Before the first public release, inspect each tarball:

```sh
pnpm --filter @brightblur/crypto pack --pack-destination /tmp/bbp-packages
pnpm --filter @brightblur/bbp pack --pack-destination /tmp/bbp-packages
pnpm --filter @brightblur/bbp-compositor pack --pack-destination /tmp/bbp-packages
pnpm --filter @brightblur/bbp-viewer pack --pack-destination /tmp/bbp-packages
```

Publish from a tagged GitHub Actions release using npm Trusted Publishing. The
packages use `publishConfig.access = public`; the npm organisation and trusted
publisher must be configured for each package before the first publish. Use
these GitHub Actions trusted-publisher values:

- Organisation: `brightblur`
- Repository: `brightblur-protocol`
- Workflow filename: `publish.yml`
- Allowed action: `npm publish`

The first-release order is:

1. Create the `brightblur` npm organisation, if it does not already exist, and
   configure the trusted publisher for all four packages.
2. Push `main` to GitHub and confirm the repository is connected to Pages.
3. Attach `protocol.brightblur.app` to the Pages project.
4. Push the matching release tag. The tag starts the publish workflow:

```sh
git push -u origin main
git push origin v0.1.0-alpha.1
```

Do not push the release tag before npm Trusted Publishing is configured: a
`v*` tag intentionally invokes `publish.yml`.

## Cloudflare Pages

Create the site as a Git-connected Cloudflare Pages project named
`brightblur-protocol` in the BrightBlur Cloudflare account:

- Root directory: `/`
- Build command: `pnpm build:pages`
- Build output directory: `apps/bbp-preview/dist`
- Production branch: `main`
- Environment variable: `PNPM_VERSION=10.33.0`
- Environment variable: `NODE_VERSION=22`

Connect the GitHub repository `brightblur/brightblur-protocol` when creating the
project. `build:pages` pins the Rust toolchain and installs a checksum-verified
`wasm-pack` binary before building the packages and static site.

If Cloudflare presents a **Deploy command** field, the project is using Workers
Builds rather than the classic Pages Git flow. Set it to `pnpm deploy:pages`;
the repository command explicitly uploads the built directory to the
`brightblur-protocol` Pages project. Do not leave the default
`npx wrangler deploy`, which attempts to detect a Worker at the workspace root.

For an exceptional manual deployment, build and upload the output directly:

```sh
pnpm deploy:pages -- --branch main
```

Add `protocol.brightblur.app` under **Custom domains**. The hostname should be
attached to this Pages project, not to a separate Worker route.

The repository also contains `wrangler.jsonc`, so the built site can be tested
locally with `pnpm exec wrangler pages dev apps/bbp-preview/dist` after building.

## Native implementation

The native implementation lives in
[`apps/bbp-preview-macos`](../apps/bbp-preview-macos/). It is a Swift Package
and a native macOS preview application backed by the shared Rust crypto core.
