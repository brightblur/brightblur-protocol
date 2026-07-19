use js_sys::Uint8Array;
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

use crate::{
    decrypt_content, decrypt_wrap, derive_master_seed, encapsulate_deterministic, encrypt_content,
    encrypt_wrap, generate_deterministic_keypair, generate_keypair, keypair_from_xwing_seed,
    random_bytes_vec, sha256, split_key, Error,
};

fn error(error: Error) -> JsValue {
    JsValue::from_str(&format!("BBP crypto error: {error:?}"))
}

fn output(bytes: Vec<u8>) -> Uint8Array {
    let bytes = Zeroizing::new(bytes);
    Uint8Array::from(bytes.as_slice())
}

fn result(value: Result<Vec<u8>, Error>) -> Result<Uint8Array, JsValue> {
    value.map(output).map_err(error)
}

#[wasm_bindgen]
pub fn bbp_generate_keypair() -> Result<Uint8Array, JsValue> {
    result(generate_keypair())
}

#[wasm_bindgen]
pub fn bbp_xwing_keypair_from_seed(seed: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let seed = Zeroizing::new(seed);
    result(keypair_from_xwing_seed(&seed))
}

#[wasm_bindgen]
pub fn bbp_xwing_encapsulate_deterministic(
    public_key: Vec<u8>,
    randomness: Vec<u8>,
) -> Result<Uint8Array, JsValue> {
    let public_key = Zeroizing::new(public_key);
    let randomness = Zeroizing::new(randomness);
    result(encapsulate_deterministic(&public_key, &randomness))
}

#[wasm_bindgen]
pub fn bbp_xwing_decapsulate(
    ciphertext: Vec<u8>,
    private_key: Vec<u8>,
) -> Result<Uint8Array, JsValue> {
    let ciphertext = Zeroizing::new(ciphertext);
    let private_key = Zeroizing::new(private_key);
    result(crate::decapsulate_xwing(&ciphertext, &private_key).map(|shared| shared.to_vec()))
}

#[wasm_bindgen]
pub fn bbp_generate_deterministic_keypair(master_seed: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let master_seed = Zeroizing::new(master_seed);
    result(generate_deterministic_keypair(&master_seed))
}

#[wasm_bindgen]
pub fn bbp_derive_master_seed(mnemonic: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let mnemonic = Zeroizing::new(mnemonic);
    result(derive_master_seed(&mnemonic))
}

#[wasm_bindgen]
pub fn bbp_encrypt_wrap(data: Vec<u8>, public_key: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let data = Zeroizing::new(data);
    let public_key = Zeroizing::new(public_key);
    result(encrypt_wrap(&data, &public_key))
}

#[wasm_bindgen]
pub fn bbp_decrypt_wrap(envelope: Vec<u8>, private_key: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let envelope = Zeroizing::new(envelope);
    let private_key = Zeroizing::new(private_key);
    result(decrypt_wrap(&envelope, &private_key))
}

#[wasm_bindgen]
pub fn bbp_encrypt_content(plaintext: Vec<u8>, content_key: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let plaintext = Zeroizing::new(plaintext);
    let content_key = Zeroizing::new(content_key);
    result(encrypt_content(&plaintext, &content_key))
}

#[wasm_bindgen]
pub fn bbp_decrypt_content(ciphertext: Vec<u8>, content_key: Vec<u8>) -> Result<Uint8Array, JsValue> {
    let ciphertext = Zeroizing::new(ciphertext);
    let content_key = Zeroizing::new(content_key);
    result(decrypt_content(&ciphertext, &content_key))
}

#[wasm_bindgen]
pub fn bbp_split_key(share_count: usize) -> Result<Uint8Array, JsValue> {
    result(split_key(share_count))
}

#[wasm_bindgen]
pub fn bbp_random_bytes(length: usize) -> Result<Uint8Array, JsValue> {
    result(random_bytes_vec(length))
}

#[wasm_bindgen]
pub fn bbp_sha256(bytes: Vec<u8>) -> Uint8Array {
    let bytes = Zeroizing::new(bytes);
    output(sha256(&bytes).to_vec())
}
