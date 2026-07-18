#ifndef BBP_CRYPTO_H
#define BBP_CRYPTO_H

#include <stddef.h>
#include <stdint.h>

typedef struct {
	uint8_t *ptr;
	size_t len;
} BbpBuffer;

int32_t bbp_decrypt_wrap(const uint8_t *envelope,
	                     size_t envelope_len,
	                     const uint8_t *private_key,
	                     size_t private_key_len,
	                     BbpBuffer *out);

int32_t bbp_decrypt_content(const uint8_t *ciphertext,
	                         size_t ciphertext_len,
	                         const uint8_t *content_key,
	                         size_t content_key_len,
	                         BbpBuffer *out);

int32_t bbp_derive_master_seed(const uint8_t *mnemonic,
                               size_t mnemonic_len,
                               BbpBuffer *out);

int32_t bbp_generate_deterministic_keypair(const uint8_t *master_seed,
                                           size_t master_seed_len,
                                           BbpBuffer *out);

void bbp_free_buffer(BbpBuffer buffer);

#endif
