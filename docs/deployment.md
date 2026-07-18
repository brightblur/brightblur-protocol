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

Publish tagged releases through GitHub Actions using npm Trusted Publishing.
The packages use `publishConfig.access = public`. After the one-time authenticated
bootstrap publication creates the packages, configure these GitHub Actions
trusted-publisher values for each package:

- Organisation: `brightblur`
- Repository: `brightblur-protocol`
- Workflow filename: `publish.yml`
- Allowed action: `npm publish`

Prereleases are published under the npm `next` dist-tag. The publication script
checks each package version before publishing, so a partially completed release
can be retried without attempting to overwrite packages that reached npm.

The first-release order is:

1. Create the `brightblur` npm organisation, if it does not already exist.
2. Pack and publish the first versions with an authenticated organisation owner.
3. Configure the trusted publisher for all four packages.
4. Push `main` and the matching release tag. The tag starts the publish workflow:

```sh
git push -u origin main
git push origin v0.1.0-alpha.1
```

For later releases, do not push the release tag before npm Trusted Publishing is
configured: a `v*` tag intentionally invokes `publish.yml`.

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
Builds rather than Pages Git integration. Create a Pages project instead; Pages
uploads the configured build output automatically and does not require a deploy
command.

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
