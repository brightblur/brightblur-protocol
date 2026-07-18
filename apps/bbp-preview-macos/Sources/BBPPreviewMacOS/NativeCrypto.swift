import BBPCryptoFFI
import Foundation

enum NativeCrypto {
	private static let masterSeedBytes = 96
	private static let keypairBytes = 1216 + 32

	static func deriveMasterSeed(from mnemonic: String) -> Data? {
		let canonicalMnemonic = canonicaliseMnemonic(mnemonic)
		guard !canonicalMnemonic.isEmpty else { return nil }
		let input = Data(canonicalMnemonic.utf8)
		var output = BbpBuffer(ptr: nil, len: 0)
		let status: Int32 = input.withUnsafeBytes { inputBytes in
			guard let inputPointer = inputBytes.bindMemory(to: UInt8.self).baseAddress else { return -1 }
			return bbp_derive_master_seed(inputPointer, input.count, &output)
		}
		guard status == 0, output.len == masterSeedBytes, let pointer = output.ptr else { return nil }
		defer { bbp_free_buffer(output) }
		return Data(bytes: pointer, count: output.len)
	}

	static func privateKey(fromMnemonic mnemonic: String) -> Data? {
		guard var seed = deriveMasterSeed(from: mnemonic) else { return nil }
		defer { seed.resetBytes(in: 0..<seed.count) }

		var output = BbpBuffer(ptr: nil, len: 0)
		let status: Int32 = seed.withUnsafeBytes { seedBytes in
			guard let seedPointer = seedBytes.bindMemory(to: UInt8.self).baseAddress else { return -1 }
			return bbp_generate_deterministic_keypair(seedPointer, seed.count, &output)
		}
		guard status == 0, output.len == keypairBytes, let pointer = output.ptr else { return nil }
		defer { bbp_free_buffer(output) }
		return Data(bytes: pointer.advanced(by: keypairBytes - 32), count: 32)
	}

	static func decryptWrap(_ envelope: Data, privateKey: Data) -> Data? {
		decrypt(envelope, key: privateKey, operation: bbp_decrypt_wrap)
	}

	static func decryptContent(_ ciphertext: Data, contentKey: Data) -> Data? {
		decrypt(ciphertext, key: contentKey, operation: bbp_decrypt_content)
	}

	static func combineIntersectionShares(_ shares: [Data]) -> Data? {
		guard let first = shares.first,
			  shares.count >= 2,
			  first.count == 32,
			  shares.allSatisfy({ $0.count == first.count }) else { return nil }
		return Data((0..<first.count).map { index in
			shares.reduce(UInt8(0)) { result, share in result ^ share[index] }
		})
	}

	private static func decrypt(
		_ ciphertext: Data,
		key: Data,
		operation: (UnsafePointer<UInt8>, Int, UnsafePointer<UInt8>, Int, UnsafeMutablePointer<BbpBuffer>?) -> Int32
	) -> Data? {
		guard !ciphertext.isEmpty, !key.isEmpty else { return nil }
		var output = BbpBuffer(ptr: nil, len: 0)
		let status: Int32 = ciphertext.withUnsafeBytes { ciphertextBytes in
			key.withUnsafeBytes { keyBytes in
				guard let ciphertextPointer = ciphertextBytes.bindMemory(to: UInt8.self).baseAddress,
					  let keyPointer = keyBytes.bindMemory(to: UInt8.self).baseAddress else { return -1 }
				return operation(
					ciphertextPointer,
					ciphertext.count,
					keyPointer,
					key.count,
					&output
				)
			}
		}
		guard status == 0, let pointer = output.ptr else { return nil }
		defer { bbp_free_buffer(output) }
		return Data(bytes: pointer, count: output.len)
	}

	static func privateKey(from text: String) -> Data? {
		let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return nil }
		if let hex = decodeHex(trimmed), hex.count == 32 { return hex }
		if let base64 = Data(base64Encoded: trimmed), base64.count == 32 { return base64 }
		return nil
	}

	private static func canonicaliseMnemonic(_ mnemonic: String) -> String {
		mnemonic
			.decomposedStringWithCompatibilityMapping
			.split(whereSeparator: { $0.isWhitespace })
			.joined(separator: " ")
			.lowercased()
	}

	private static func decodeHex(_ text: String) -> Data? {
		guard text.count == 64, text.allSatisfy({ $0.isHexDigit }) else { return nil }
		var bytes = Data(capacity: 32)
		var index = text.startIndex
		for _ in 0..<32 {
			let next = text.index(index, offsetBy: 2)
			guard let byte = UInt8(text[index..<next], radix: 16) else { return nil }
			bytes.append(byte)
			index = next
		}
		return bytes
	}
}
