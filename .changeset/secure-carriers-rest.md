---
"@brightblur/crypto": patch
"@brightblur/bbp": patch
"@brightblur/bbp-viewer": patch
---

Harden BBP encoding and decoding across the Rust, WASM, browser, and native Swift implementations. This release adds bounded parsing and authoring, canonical X-Wing wrap validation, safe-base binding, deterministic carrier validation, extended WebP compatibility, and explicit low-level APIs, while removing the unused trial-tag envelope format.
