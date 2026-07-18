#!/bin/sh
set -eu

RUST_VERSION="1.93.1"
WASM_PACK_VERSION="0.14.0"
WASM_PACK_SHA256="278a8d668085821f4d1a637bd864f1713f872b0ae3a118c77562a308c0abfe8d"
WASM_TARGET="wasm32-unknown-unknown"

export PATH="$HOME/.cargo/bin:$PATH"
export RUSTUP_TOOLCHAIN="$RUST_VERSION"

if ! command -v rustup >/dev/null 2>&1; then
	curl --proto '=https' --tlsv1.2 --fail --silent --show-error https://sh.rustup.rs |
		sh -s -- -y --profile minimal --default-toolchain "$RUST_VERSION"
fi

rustup set auto-self-update disable
rustup toolchain install "$RUST_VERSION" --profile minimal --target "$WASM_TARGET"

if ! command -v wasm-pack >/dev/null 2>&1 || [ "$(wasm-pack --version)" != "wasm-pack $WASM_PACK_VERSION" ]; then
	archive="wasm-pack-v${WASM_PACK_VERSION}-x86_64-unknown-linux-musl.tar.gz"
	directory="${archive%.tar.gz}"
	temporary_directory="$(mktemp -d)"
	trap 'rm -rf "$temporary_directory"' EXIT HUP INT TERM

	curl --proto '=https' --tlsv1.2 --fail --location --silent --show-error \
		"https://github.com/wasm-bindgen/wasm-pack/releases/download/v${WASM_PACK_VERSION}/${archive}" \
		--output "$temporary_directory/$archive"
	printf '%s  %s\n' "$WASM_PACK_SHA256" "$temporary_directory/$archive" | sha256sum --check --status
	tar -xzf "$temporary_directory/$archive" -C "$temporary_directory"
	mkdir -p "$HOME/.cargo/bin"
	install -m 0755 "$temporary_directory/$directory/wasm-pack" "$HOME/.cargo/bin/wasm-pack"
fi

wasm-pack --version

if [ "${1:-}" != "--prepare-only" ]; then
	pnpm build:site
fi
