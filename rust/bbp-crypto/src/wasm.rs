use wasm_bindgen::prelude::*;

use crate::{
    decrypt_content, decrypt_wrap, derive_master_seed, encapsulate_deterministic, encrypt_content,
    encrypt_wrap, generate_deterministic_keypair, generate_keypair, keypair_from_xwing_seed,
    matches_trial_tag, random_bytes_vec, sha256, split_key, Error,
};

fn error(error: Error) -> JsValue {
    JsValue::from_str(&format!("BBP crypto error: {error:?}"))
}

#[wasm_bindgen]
pub fn bbp_generate_keypair() -> Result<Vec<u8>, JsValue> {
    generate_keypair().map_err(error)
}

#[wasm_bindgen]
pub fn bbp_xwing_keypair_from_seed(seed: &[u8]) -> Result<Vec<u8>, JsValue> {
    keypair_from_xwing_seed(seed).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_xwing_encapsulate_deterministic(
    public_key: &[u8],
    randomness: &[u8],
) -> Result<Vec<u8>, JsValue> {
    encapsulate_deterministic(public_key, randomness).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_xwing_decapsulate(ciphertext: &[u8], private_key: &[u8]) -> Result<Vec<u8>, JsValue> {
    crate::decapsulate_xwing(ciphertext, private_key)
        .map(|shared| shared.to_vec())
        .map_err(error)
}

#[wasm_bindgen]
pub fn bbp_generate_deterministic_keypair(master_seed: &[u8]) -> Result<Vec<u8>, JsValue> {
    generate_deterministic_keypair(master_seed).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_derive_master_seed(mnemonic: &[u8]) -> Result<Vec<u8>, JsValue> {
    derive_master_seed(mnemonic).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_encrypt_wrap(
    data: &[u8],
    public_key: &[u8],
    trial_tag: bool,
) -> Result<Vec<u8>, JsValue> {
    encrypt_wrap(data, public_key, trial_tag).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_decrypt_wrap(envelope: &[u8], private_key: &[u8]) -> Result<Vec<u8>, JsValue> {
    decrypt_wrap(envelope, private_key).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_matches_trial_tag(envelope: &[u8], private_key: &[u8]) -> Result<bool, JsValue> {
    matches_trial_tag(envelope, private_key).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_encrypt_content(plaintext: &[u8], content_key: &[u8]) -> Result<Vec<u8>, JsValue> {
    encrypt_content(plaintext, content_key).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_decrypt_content(ciphertext: &[u8], content_key: &[u8]) -> Result<Vec<u8>, JsValue> {
    decrypt_content(ciphertext, content_key).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_split_key(share_count: usize) -> Result<Vec<u8>, JsValue> {
    split_key(share_count).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_random_bytes(length: usize) -> Result<Vec<u8>, JsValue> {
    random_bytes_vec(length).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_sha256(bytes: &[u8]) -> Vec<u8> {
    sha256(bytes).to_vec()
}
