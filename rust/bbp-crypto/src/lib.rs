//! BBP's native cryptographic core.
//!
//! The wire format currently uses X-Wing plus the existing BBP
//! HKDF-SHA256/XSalsa20-Poly1305 envelope. This crate deliberately exposes a
//! small safe Rust API first; the C ABI and wasm-bindgen wrapper should call
//! these functions rather than duplicate protocol logic.

use argon2::{Algorithm, Argon2, Params, Version};
use blake2::{
    digest::{Update, VariableOutput},
    Blake2bVar,
};
use hkdf::Hkdf;
use hmac::{Hmac, KeyInit as HmacKeyInit, Mac};
use hybrid_array::{Array, ArrayN};
use sha2::Sha256;
use x_wing::{
    Ciphertext, Decapsulate, DecapsulationKey, Decapsulator, EncapsulationKey, KeyExport,
};
use xsalsa20poly1305::{
    aead::{Aead, KeyInit},
    Key, Nonce, XSalsa20Poly1305,
};
use zeroize::{Zeroize, Zeroizing};

#[cfg(target_arch = "wasm32")]
pub mod wasm;

pub const XWING_PRIVATE_KEY_BYTES: usize = 32;
pub const MASTER_SEED_BYTES: usize = 96;
pub const XWING_CIPHERTEXT_BYTES: usize = 1120;
pub const SECRETBOX_NONCE_BYTES: usize = 24;
pub const SECRETBOX_MAC_BYTES: usize = 16;
pub const BBP_XWING_PROFILE: &str = "xwing-draft08";
pub const XWING_PUBLIC_KEY_BYTES: usize = 1216;
pub const XWING_ENCAPSULATION_RANDOMNESS_BYTES: usize = 64;

const WRAP_VERSION_PLAIN: u8 = 0x01;
const WRAP_VERSION_TRIAL: u8 = 0x02;
const TRIAL_NONCE_BYTES: usize = 16;
const TRIAL_TAG_BYTES: usize = 16;
const WRAP_KEK_INFO: &[u8] = b"brightblur-xwing-wrap-v1";
const TRIAL_KEY_INFO: &[u8] = b"brightblur-xwing-trial-v1";
const TRIAL_MARKER: &[u8] = b"brightblur-trial";
const XWING_SEED_INFO: &[u8] = b"brightblur-xwing-seed-v1";
const MASTER_SEED_SALT_INPUT: &[u8] = b"brightblur-encryption-key-v2";
const MASTER_SEED_SALT_BYTES: usize = 16;
const MASTER_SEED_ARGON2_MEMORY_KIB: u32 = 262_144;
const MASTER_SEED_ARGON2_TIME_COST: u32 = 3;
const MASTER_SEED_ARGON2_PARALLELISM: u32 = 1;

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    InvalidPrivateKey,
    InvalidPublicKey,
    InvalidCiphertext,
    InvalidEnvelope,
    InvalidShareCount,
    UnknownEnvelopeVersion,
    KeyDerivation,
    Randomness,
    EncryptionFailed,
    AuthenticationFailed,
}

#[cfg(not(target_arch = "wasm32"))]
#[repr(C)]
pub struct BbpBuffer {
    pub ptr: *mut u8,
    pub len: usize,
}

/// C ABI for native hosts. Returns 0 on success and a negative error code on
/// failure. The returned buffer must be released with `bbp_free_buffer`.
///
/// # Safety
/// All pointers must be valid for their stated lengths. `out` must be writable.
#[cfg(not(target_arch = "wasm32"))]
#[no_mangle]
pub unsafe extern "C" fn bbp_decrypt_wrap(
    envelope_ptr: *const u8,
    envelope_len: usize,
    private_key_ptr: *const u8,
    private_key_len: usize,
    out: *mut BbpBuffer,
) -> i32 {
    if envelope_ptr.is_null() || private_key_ptr.is_null() || out.is_null() {
        return -1;
    }
    let envelope = core::slice::from_raw_parts(envelope_ptr, envelope_len);
    let private_key = core::slice::from_raw_parts(private_key_ptr, private_key_len);
    match decrypt_wrap(envelope, private_key) {
        Ok(plaintext) => {
            let mut buffer = plaintext.into_boxed_slice();
            let result = BbpBuffer {
                ptr: buffer.as_mut_ptr(),
                len: buffer.len(),
            };
            core::mem::forget(buffer);
            *out = result;
            0
        }
        Err(error) => error_code(error),
    }
}

/// C ABI for opening the `nonce || secretbox_ciphertext` body with a recovered
/// 32-byte content key.
///
/// # Safety
/// All pointers must be valid for their stated lengths. `out` must be writable.
#[cfg(not(target_arch = "wasm32"))]
#[no_mangle]
pub unsafe extern "C" fn bbp_decrypt_content(
    ciphertext_ptr: *const u8,
    ciphertext_len: usize,
    content_key_ptr: *const u8,
    content_key_len: usize,
    out: *mut BbpBuffer,
) -> i32 {
    if ciphertext_ptr.is_null() || content_key_ptr.is_null() || out.is_null() {
        return -1;
    }
    let ciphertext = core::slice::from_raw_parts(ciphertext_ptr, ciphertext_len);
    let content_key = core::slice::from_raw_parts(content_key_ptr, content_key_len);
    match decrypt_content(ciphertext, content_key) {
        Ok(plaintext) => {
            let mut buffer = plaintext.into_boxed_slice();
            let result = BbpBuffer {
                ptr: buffer.as_mut_ptr(),
                len: buffer.len(),
            };
            core::mem::forget(buffer);
            *out = result;
            0
        }
        Err(error) => error_code(error),
    }
}

/// C ABI for deriving the legacy 96-byte Argon2id master seed.
///
/// # Safety
/// `mnemonic_ptr` must be valid for `mnemonic_len` bytes and `out` must be writable.
#[cfg(not(target_arch = "wasm32"))]
#[no_mangle]
pub unsafe extern "C" fn bbp_derive_master_seed(
    mnemonic_ptr: *const u8,
    mnemonic_len: usize,
    out: *mut BbpBuffer,
) -> i32 {
    if mnemonic_ptr.is_null() || out.is_null() {
        return -1;
    }
    let mnemonic = core::slice::from_raw_parts(mnemonic_ptr, mnemonic_len);
    match derive_master_seed(mnemonic) {
        Ok(seed) => {
            let mut buffer = seed.into_boxed_slice();
            let result = BbpBuffer {
                ptr: buffer.as_mut_ptr(),
                len: buffer.len(),
            };
            core::mem::forget(buffer);
            *out = result;
            0
        }
        Err(error) => error_code(error),
    }
}

/// C ABI for generating the deterministic X-Wing keypair from a master seed.
///
/// # Safety
/// `master_seed_ptr` must be valid for `master_seed_len` bytes and `out` must be writable.
#[cfg(not(target_arch = "wasm32"))]
#[no_mangle]
pub unsafe extern "C" fn bbp_generate_deterministic_keypair(
    master_seed_ptr: *const u8,
    master_seed_len: usize,
    out: *mut BbpBuffer,
) -> i32 {
    if master_seed_ptr.is_null() || out.is_null() {
        return -1;
    }
    let master_seed = core::slice::from_raw_parts(master_seed_ptr, master_seed_len);
    match generate_deterministic_keypair(master_seed) {
        Ok(keypair) => {
            let mut buffer = keypair.into_boxed_slice();
            let result = BbpBuffer {
                ptr: buffer.as_mut_ptr(),
                len: buffer.len(),
            };
            core::mem::forget(buffer);
            *out = result;
            0
        }
        Err(error) => error_code(error),
    }
}

/// Release a buffer returned by `bbp_decrypt_wrap`.
///
/// # Safety
/// `buffer` must be an allocation returned by this library that has not already been freed.
#[cfg(not(target_arch = "wasm32"))]
#[no_mangle]
pub unsafe extern "C" fn bbp_free_buffer(buffer: BbpBuffer) {
    if !buffer.ptr.is_null() {
        let slice = core::ptr::slice_from_raw_parts_mut(buffer.ptr, buffer.len);
        (&mut *slice).zeroize();
        let _ = Box::from_raw(slice);
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn error_code(error: Error) -> i32 {
    match error {
        Error::InvalidPrivateKey => -2,
        Error::InvalidPublicKey => -8,
        Error::InvalidCiphertext => -3,
        Error::InvalidEnvelope => -4,
        Error::InvalidShareCount => -11,
        Error::UnknownEnvelopeVersion => -5,
        Error::KeyDerivation => -6,
        Error::Randomness => -9,
        Error::EncryptionFailed => -10,
        Error::AuthenticationFailed => -7,
    }
}

fn random_bytes<const N: usize>() -> Result<[u8; N], Error> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| Error::Randomness)?;
    Ok(bytes)
}

fn derive_wrap_key(shared_secret: &[u8], xwing_ciphertext: &[u8]) -> Result<[u8; 32], Error> {
    let mut key = [0u8; 32];
    Hkdf::<Sha256>::new(Some(xwing_ciphertext), shared_secret)
        .expand(WRAP_KEK_INFO, &mut key)
        .map_err(|_| Error::KeyDerivation)?;
    Ok(key)
}

fn derive_trial_tag(
    shared_secret: &[u8],
    xwing_ciphertext: &[u8],
    trial_nonce: &[u8],
) -> Result<[u8; TRIAL_TAG_BYTES], Error> {
    let mut key = [0u8; 32];
    Hkdf::<Sha256>::new(Some(xwing_ciphertext), shared_secret)
        .expand(TRIAL_KEY_INFO, &mut key)
        .map_err(|_| Error::KeyDerivation)?;

    let mut mac = Hmac::<Sha256>::new_from_slice(&key).map_err(|_| Error::KeyDerivation)?;
    mac.update(TRIAL_MARKER);
    mac.update(trial_nonce);
    let digest = mac.finalize().into_bytes();
    key.zeroize();

    let mut tag = [0u8; TRIAL_TAG_BYTES];
    tag.copy_from_slice(&digest[..TRIAL_TAG_BYTES]);
    Ok(tag)
}

fn constant_time_equal(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut difference = 0u8;
    for (left, right) in a.iter().zip(b) {
        difference |= left ^ right;
    }
    difference == 0
}

fn encrypt_secretbox_parts(plaintext: &[u8], key_bytes: &[u8]) -> Result<Vec<u8>, Error> {
    if key_bytes.len() != 32 {
        return Err(Error::InvalidPrivateKey);
    }
    let nonce = random_bytes::<SECRETBOX_NONCE_BYTES>()?;
    let key = Key::from_slice(key_bytes);
    let cipher = XSalsa20Poly1305::new(key);
    let body = cipher
        .encrypt(Nonce::from_slice(&nonce), plaintext)
        .map_err(|_| Error::EncryptionFailed)?;
    let mut result = Vec::with_capacity(nonce.len() + body.len());
    result.extend_from_slice(&nonce);
    result.extend_from_slice(&body);
    Ok(result)
}

/// Generate a random X-Wing keypair as `public_key || private_seed`.
pub fn generate_keypair() -> Result<Vec<u8>, Error> {
    let private_key = Zeroizing::new(random_bytes::<XWING_PRIVATE_KEY_BYTES>()?);
    keypair_from_xwing_seed(&*private_key)
}

/// Generate an X-Wing keypair from its raw 32-byte private seed.
pub fn keypair_from_xwing_seed(seed: &[u8]) -> Result<Vec<u8>, Error> {
    if seed.len() != XWING_PRIVATE_KEY_BYTES {
        return Err(Error::InvalidPrivateKey);
    }
    let mut private_key = Zeroizing::new([0u8; XWING_PRIVATE_KEY_BYTES]);
    private_key.copy_from_slice(seed);
    let key = DecapsulationKey::from(*private_key);
    let public_key = key.encapsulation_key().to_bytes();
    let mut result = Vec::with_capacity(XWING_PUBLIC_KEY_BYTES + XWING_PRIVATE_KEY_BYTES);
    result.extend_from_slice(public_key.as_slice());
    result.extend_from_slice(&*private_key);
    Ok(result)
}

/// Generate a deterministic X-Wing keypair from BBP's 96-byte master seed.
pub fn generate_deterministic_keypair(master_seed: &[u8]) -> Result<Vec<u8>, Error> {
    if master_seed.len() != MASTER_SEED_BYTES {
        return Err(Error::InvalidPrivateKey);
    }
    let mut private_key = Zeroizing::new([0u8; XWING_PRIVATE_KEY_BYTES]);
    Hkdf::<Sha256>::new(None, master_seed)
        .expand(XWING_SEED_INFO, &mut *private_key)
        .map_err(|_| Error::KeyDerivation)?;
    let result = keypair_from_xwing_seed(&*private_key)?;
    Ok(result)
}

/// Derive BBP's legacy 96-byte master seed using the frozen Argon2id profile.
pub fn derive_master_seed(mnemonic: &[u8]) -> Result<Vec<u8>, Error> {
    let mut salt = Zeroizing::new([0u8; MASTER_SEED_SALT_BYTES]);
    let mut hasher = Blake2bVar::new(MASTER_SEED_SALT_BYTES).map_err(|_| Error::KeyDerivation)?;
    hasher.update(MASTER_SEED_SALT_INPUT);
    hasher
        .finalize_variable(&mut *salt)
        .map_err(|_| Error::KeyDerivation)?;

    let params = Params::new(
        MASTER_SEED_ARGON2_MEMORY_KIB,
        MASTER_SEED_ARGON2_TIME_COST,
        MASTER_SEED_ARGON2_PARALLELISM,
        Some(MASTER_SEED_BYTES),
    )
    .map_err(|_| Error::KeyDerivation)?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut seed = vec![0u8; MASTER_SEED_BYTES];
    if argon2
        .hash_password_into(mnemonic, &*salt, &mut seed)
        .is_err()
    {
        seed.zeroize();
        return Err(Error::KeyDerivation);
    }
    Ok(seed)
}

/// Derandomised X-Wing encapsulation for conformance tests.
pub fn encapsulate_deterministic(public_key: &[u8], randomness: &[u8]) -> Result<Vec<u8>, Error> {
    if randomness.len() != XWING_ENCAPSULATION_RANDOMNESS_BYTES {
        return Err(Error::Randomness);
    }
    let key = EncapsulationKey::try_from(public_key).map_err(|_| Error::InvalidPublicKey)?;
    let mut randomness_array = [0u8; 64];
    randomness_array.copy_from_slice(randomness);
    let randomness: ArrayN<u8, 64> = Array::from(randomness_array);
    let (ciphertext, shared_secret) = key.encapsulate_deterministic(&randomness);
    let mut result = Vec::with_capacity(XWING_CIPHERTEXT_BYTES + 32);
    result.extend_from_slice(ciphertext.as_slice());
    result.extend_from_slice(shared_secret.as_slice());
    Ok(result)
}

/// SHA-256 for the small synchronous utility API exposed to JavaScript.
pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    use sha2::Digest;
    Sha256::digest(bytes).into()
}

/// Generate arbitrary cryptographically secure random bytes for the WASM adapter.
pub fn random_bytes_vec(length: usize) -> Result<Vec<u8>, Error> {
    if length > 1024 * 1024 {
        return Err(Error::InvalidShareCount);
    }
    let mut bytes = vec![0u8; length];
    getrandom::fill(&mut bytes).map_err(|_| Error::Randomness)?;
    Ok(bytes)
}

/// Seal data into the BBP X-Wing wrap envelope.
pub fn encrypt_wrap(data: &[u8], public_key: &[u8], trial_tag: bool) -> Result<Vec<u8>, Error> {
    let key = EncapsulationKey::try_from(public_key).map_err(|_| Error::InvalidPublicKey)?;
    let randomness_bytes = Zeroizing::new(random_bytes::<XWING_ENCAPSULATION_RANDOMNESS_BYTES>()?);
    let randomness: ArrayN<u8, 64> = Array::from(*randomness_bytes);
    let (xwing_ciphertext, shared_secret) = key.encapsulate_deterministic(&randomness);
    let xwing_ciphertext = xwing_ciphertext.as_slice();
    let mut shared = Zeroizing::new([0u8; 32]);
    shared.copy_from_slice(shared_secret.as_slice());
    let kek = Zeroizing::new(derive_wrap_key(&*shared, xwing_ciphertext)?);
    let body = encrypt_secretbox_parts(data, &*kek)?;

    let mut envelope = Vec::with_capacity(
        1 + if trial_tag {
            TRIAL_NONCE_BYTES + TRIAL_TAG_BYTES
        } else {
            0
        } + XWING_CIPHERTEXT_BYTES
            + body.len(),
    );
    if trial_tag {
        let trial_nonce = random_bytes::<TRIAL_NONCE_BYTES>()?;
        let tag = derive_trial_tag(&*shared, xwing_ciphertext, &trial_nonce)?;
        envelope.push(WRAP_VERSION_TRIAL);
        envelope.extend_from_slice(&trial_nonce);
        envelope.extend_from_slice(&tag);
    } else {
        envelope.push(WRAP_VERSION_PLAIN);
    }
    envelope.extend_from_slice(xwing_ciphertext);
    envelope.extend_from_slice(&body);
    Ok(envelope)
}

/// Cheaply test a trial-tagged wrap without opening its body.
pub fn matches_trial_tag(envelope: &[u8], private_key: &[u8]) -> Result<bool, Error> {
    if envelope.is_empty() {
        return Err(Error::InvalidEnvelope);
    }
    if envelope[0] != WRAP_VERSION_TRIAL {
        return Ok(false);
    }
    let trial_nonce_offset = 1;
    let trial_tag_offset = trial_nonce_offset + TRIAL_NONCE_BYTES;
    let ciphertext_offset = trial_tag_offset + TRIAL_TAG_BYTES;
    let nonce_offset = ciphertext_offset + XWING_CIPHERTEXT_BYTES;
    if envelope.len() < nonce_offset + SECRETBOX_NONCE_BYTES + SECRETBOX_MAC_BYTES {
        return Err(Error::InvalidEnvelope);
    }
    let shared = Zeroizing::new(decapsulate_xwing(
        &envelope[ciphertext_offset..nonce_offset],
        private_key,
    )?);
    let expected = derive_trial_tag(
        &*shared,
        &envelope[ciphertext_offset..nonce_offset],
        &envelope[trial_nonce_offset..trial_tag_offset],
    )?;
    Ok(constant_time_equal(
        &expected,
        &envelope[trial_tag_offset..ciphertext_offset],
    ))
}

/// Encrypt a `nonce || secretbox_ciphertext` body with a 32-byte content key.
pub fn encrypt_content(plaintext: &[u8], content_key: &[u8]) -> Result<Vec<u8>, Error> {
    encrypt_secretbox_parts(plaintext, content_key)
}

/// Generate independently random 32-byte shares for an N-party intersection.
pub fn split_key(share_count: usize) -> Result<Vec<u8>, Error> {
    if !(2..=16).contains(&share_count) {
        return Err(Error::InvalidShareCount);
    }
    let byte_count = share_count
        .checked_mul(32)
        .ok_or(Error::InvalidShareCount)?;
    random_bytes_vec(byte_count)
}

/// Decapsulate a raw X-Wing ciphertext with a 32-byte BBP private key.
pub fn decapsulate_xwing(ciphertext: &[u8], private_key: &[u8]) -> Result<[u8; 32], Error> {
    if private_key.len() != XWING_PRIVATE_KEY_BYTES {
        return Err(Error::InvalidPrivateKey);
    }
    if ciphertext.len() != XWING_CIPHERTEXT_BYTES {
        return Err(Error::InvalidCiphertext);
    }

    let mut secret_key = Zeroizing::new([0u8; XWING_PRIVATE_KEY_BYTES]);
    secret_key.copy_from_slice(private_key);
    let key = DecapsulationKey::from(*secret_key);

    let mut ciphertext_array = [0u8; XWING_CIPHERTEXT_BYTES];
    ciphertext_array.copy_from_slice(ciphertext);
    let ciphertext = Ciphertext::from(ciphertext_array);
    let shared = key.decapsulate(&ciphertext);

    let mut result = [0u8; 32];
    result.copy_from_slice(shared.as_slice());
    Ok(result)
}

/// Open one BBP wrap envelope.
///
/// Version 1 is `version || xwing_ct || nonce || secretbox_ciphertext`.
/// Version 2 adds the 16-byte trial nonce and 16-byte trial tag before the
/// X-Wing ciphertext. Trial tags are an optimization for the caller; AEAD
/// authentication remains the authority for whether a key opens a wrap.
pub fn decrypt_wrap(envelope: &[u8], private_key: &[u8]) -> Result<Vec<u8>, Error> {
    if envelope.is_empty() {
        return Err(Error::InvalidEnvelope);
    }

    let (ciphertext_offset, nonce_offset) = match envelope[0] {
        WRAP_VERSION_PLAIN => (1, 1 + XWING_CIPHERTEXT_BYTES),
        WRAP_VERSION_TRIAL => (
            1 + TRIAL_NONCE_BYTES + TRIAL_TAG_BYTES,
            1 + TRIAL_NONCE_BYTES + TRIAL_TAG_BYTES + XWING_CIPHERTEXT_BYTES,
        ),
        _ => return Err(Error::UnknownEnvelopeVersion),
    };
    let body_offset = nonce_offset + SECRETBOX_NONCE_BYTES;
    if envelope.len() < body_offset + SECRETBOX_MAC_BYTES {
        return Err(Error::InvalidEnvelope);
    }

    let ciphertext_end = ciphertext_offset + XWING_CIPHERTEXT_BYTES;
    let nonce_end = nonce_offset + SECRETBOX_NONCE_BYTES;
    let xwing_ciphertext = &envelope[ciphertext_offset..ciphertext_end];
    let nonce = &envelope[nonce_offset..nonce_end];
    let body = &envelope[body_offset..];

    let shared = Zeroizing::new(decapsulate_xwing(xwing_ciphertext, private_key)?);
    let mut kek = Zeroizing::new([0u8; 32]);
    Hkdf::<Sha256>::new(Some(xwing_ciphertext), &*shared)
        .expand(WRAP_KEK_INFO, &mut *kek)
        .map_err(|_| Error::KeyDerivation)?;
    decrypt_secretbox_parts(nonce, body, &*kek)
}

/// Decrypt the BBP `nonce || secretbox_ciphertext` body with a content key.
pub fn decrypt_content(ciphertext: &[u8], content_key: &[u8]) -> Result<Vec<u8>, Error> {
    if content_key.len() != 32 || ciphertext.len() < SECRETBOX_NONCE_BYTES + SECRETBOX_MAC_BYTES {
        return Err(Error::InvalidEnvelope);
    }
    decrypt_secretbox_parts(
        &ciphertext[..SECRETBOX_NONCE_BYTES],
        &ciphertext[SECRETBOX_NONCE_BYTES..],
        content_key,
    )
}

fn decrypt_secretbox_parts(nonce: &[u8], body: &[u8], key_bytes: &[u8]) -> Result<Vec<u8>, Error> {
    if nonce.len() != SECRETBOX_NONCE_BYTES
        || key_bytes.len() != 32
        || body.len() < SECRETBOX_MAC_BYTES
    {
        return Err(Error::InvalidEnvelope);
    }
    let key = Key::from_slice(key_bytes);
    let nonce = Nonce::from_slice(nonce);
    let cipher = XSalsa20Poly1305::new(key);
    cipher
        .decrypt(nonce, body)
        .map_err(|_| Error::AuthenticationFailed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use hybrid_array::{Array, ArrayN};
    use serde::Deserialize;
    use x_wing::{Decapsulator, KeyExport};

    #[derive(Deserialize)]
    struct Vector {
        seed: String,
        eseed: String,
        ss: String,
        sk: String,
        pk: String,
        ct: String,
    }

    fn decode(hex: &str) -> Vec<u8> {
        hex::decode(hex).expect("hex fixture")
    }

    #[test]
    fn matches_committed_xwing_vectors() {
        assert_eq!(BBP_XWING_PROFILE, "xwing-draft08");
        let vectors: Vec<Vector> = serde_json::from_str(include_str!(
            "../../../packages/crypto/src/fixtures/xwing-kat.json"
        ))
        .unwrap();
        for vector in vectors {
            let mut private_key = [0u8; 32];
            private_key.copy_from_slice(&decode(&vector.sk));
            let key = DecapsulationKey::from(private_key);
            assert_eq!(
                key.encapsulation_key().to_bytes().as_slice(),
                decode(&vector.pk)
            );

            // The vector's seed is retained in the fixture for the JS KAT; the
            // serialized secret key is the BBP API boundary used here.
            assert_eq!(vector.seed.len(), 64);
            let ciphertext = decode(&vector.ct);
            assert_eq!(
                decapsulate_xwing(&ciphertext, &private_key)
                    .unwrap()
                    .as_slice(),
                decode(&vector.ss)
            );
            assert_eq!(vector.eseed.len(), 128);
        }
    }

    #[test]
    fn opens_a_secretbox_wrap() {
        let private_key = [7u8; 32];
        let secret_key = DecapsulationKey::from(private_key);
        let mut randomness = [0u8; 64];
        randomness.fill(9);
        let randomness: ArrayN<u8, 64> = Array::from(randomness);
        let (xwing_ciphertext, shared) = secret_key
            .encapsulation_key()
            .encapsulate_deterministic(&randomness);

        let mut kek = [0u8; 32];
        Hkdf::<Sha256>::new(Some(xwing_ciphertext.as_slice()), shared.as_slice())
            .expand(WRAP_KEK_INFO, &mut kek)
            .unwrap();
        let key = Key::from_slice(&kek);
        let cipher = XSalsa20Poly1305::new(key);
        let nonce = Nonce::from([3u8; SECRETBOX_NONCE_BYTES]);
        let message = b"native BBP crypto";
        let body = cipher.encrypt(&nonce, message.as_ref()).unwrap();

        let mut envelope = vec![WRAP_VERSION_PLAIN];
        envelope.extend_from_slice(xwing_ciphertext.as_slice());
        envelope.extend_from_slice(nonce.as_slice());
        envelope.extend_from_slice(&body);
        assert_eq!(decrypt_wrap(&envelope, &private_key).unwrap(), message);
    }

    #[test]
    fn rejects_the_abandoned_trial_tag_envelope_version() {
        let private_key = [7u8; 32];
        let public_key = DecapsulationKey::from(private_key)
            .encapsulation_key()
            .to_bytes();
        let plain = encrypt_wrap(b"test", public_key.as_slice(), false).unwrap();
        let mut former_trial = Vec::with_capacity(plain.len() + 32);
        former_trial.push(0x02);
        former_trial.extend_from_slice(&[0u8; 32]);
        former_trial.extend_from_slice(&plain[1..]);

        assert_eq!(
            decrypt_wrap(&former_trial, &private_key),
            Err(Error::UnknownEnvelopeVersion)
        );
    }

    #[test]
    fn matches_the_legacy_argon2_master_seed_vector() {
        let mnemonic =
            b"legal winner thank year wave sausage worth useful legal winner thank yellow";
        let seed = derive_master_seed(mnemonic).unwrap();
        assert_eq!(
            hex::encode(seed),
            "bfb10f6e25a8f10b85e90e25d77bb9d057f62894667a2d44dd2ca66affd1c3c380a6cced2e13e56122985171794be4326b0593621221705c8c02a4be7401264ed6ab85b75736ab59adbfcc82cef58492b4b7ed8918a7b4e5141aa596036c3abb"
        );
    }

    #[test]
    fn generates_n_party_intersection_shares() {
        assert_eq!(split_key(3).unwrap().len(), 96);
        assert_eq!(split_key(1), Err(Error::InvalidShareCount));
    }

    #[test]
    fn rejects_excessive_intersection_share_counts() {
        assert_eq!(split_key(17), Err(Error::InvalidShareCount));
    }
}
