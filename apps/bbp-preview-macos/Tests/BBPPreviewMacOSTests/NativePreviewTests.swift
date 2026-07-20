import AppKit
import CryptoKit
import XCTest

@testable import BBPPreviewMacOS

@MainActor
final class NativePreviewTests: XCTestCase {
	private let phraseA = "legal winner thank year wave sausage worth useful legal winner thank yellow"
	private let phraseB = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
	private let phraseC = "letter advice cage absurd amount doctor acoustic avoid letter advice cage above"

	private func box(_ type: String, _ content: [UInt8]) -> [UInt8] {
		let length = UInt32(content.count + 8)
		return [
			UInt8(truncatingIfNeeded: length >> 24),
			UInt8(truncatingIfNeeded: length >> 16),
			UInt8(truncatingIfNeeded: length >> 8),
			UInt8(truncatingIfNeeded: length)
		]
			+ Array(type.utf8) + content
	}

	private func jpeg(withCbor cbor: [UInt8]) -> Data {
		let superbox = superbox(withCbor: cbor)
		let segmentLength = UInt16(superbox.count + 2)
		return Data([
			0xff, 0xd8, 0xff, 0xeb,
			UInt8(truncatingIfNeeded: segmentLength >> 8),
			UInt8(truncatingIfNeeded: segmentLength)
		] + superbox + [0xff, 0xd9])
	}

	private func superbox(withCbor cbor: [UInt8]) -> [UInt8] {
		let uuid: [UInt8] = [
			0x62, 0x62, 0x70, 0x2d, 0x42, 0x42, 0x50, 0x31,
			0x9c, 0x1d, 0x4e, 0x7a, 0xa5, 0x33, 0x00, 0x01
		]
		let jumd = box("jumd", uuid + [0x03] + Array("brightblur.bbp".utf8) + [0])
		return box("jumb", jumd + box("cbor", cbor))
	}

	private func riffChunk(_ type: String, _ payload: [UInt8]) -> [UInt8] {
		let length = UInt32(payload.count)
		return Array(type.utf8) + [
			UInt8(truncatingIfNeeded: length),
			UInt8(truncatingIfNeeded: length >> 8),
			UInt8(truncatingIfNeeded: length >> 16),
			UInt8(truncatingIfNeeded: length >> 24)
		] + payload + (payload.count.isMultiple(of: 2) ? [] : [0])
	}

	private func webp(chunks: [[UInt8]]) -> Data {
		let body = chunks.flatMap { $0 }
		let length = UInt32(body.count + 4)
		return Data(Array("RIFF".utf8) + [
			UInt8(truncatingIfNeeded: length),
			UInt8(truncatingIfNeeded: length >> 8),
			UInt8(truncatingIfNeeded: length >> 16),
			UInt8(truncatingIfNeeded: length >> 24)
		] + Array("WEBP".utf8) + body)
	}

	private func extendedBox(_ type: String, _ content: [UInt8]) -> [UInt8] {
		let length = UInt64(content.count + 16)
		return [0, 0, 0, 1] + Array(type.utf8) + [
			UInt8(truncatingIfNeeded: length >> 56),
			UInt8(truncatingIfNeeded: length >> 48),
			UInt8(truncatingIfNeeded: length >> 40),
			UInt8(truncatingIfNeeded: length >> 32),
			UInt8(truncatingIfNeeded: length >> 24),
			UInt8(truncatingIfNeeded: length >> 16),
			UInt8(truncatingIfNeeded: length >> 8),
			UInt8(truncatingIfNeeded: length)
		] + content
	}

	private func jpegFragment(sequence: UInt16, count: UInt16, payload: [UInt8]) -> [UInt8] {
		let framed = Array("BBPJ".utf8) + [
			0x01,
			UInt8(truncatingIfNeeded: sequence >> 8), UInt8(truncatingIfNeeded: sequence),
			UInt8(truncatingIfNeeded: count >> 8), UInt8(truncatingIfNeeded: count)
		] + payload
		let length = UInt16(framed.count + 2)
		return [
			0xff, 0xeb,
			UInt8(truncatingIfNeeded: length >> 8), UInt8(truncatingIfNeeded: length)
		] + framed
	}

	private func crc32(_ bytes: [UInt8]) -> UInt32 {
		var crc = UInt32.max
		for byte in bytes {
			crc ^= UInt32(byte)
			for _ in 0..<8 {
				crc = crc & 1 == 1 ? (crc >> 1) ^ 0xedb8_8320 : crc >> 1
			}
		}
		return crc ^ UInt32.max
	}

	private func pngChunk(_ type: String, _ payload: [UInt8]) -> [UInt8] {
		let typeBytes = Array(type.utf8)
		let length = UInt32(payload.count)
		let checksum = crc32(typeBytes + payload)
		return [
			UInt8(truncatingIfNeeded: length >> 24), UInt8(truncatingIfNeeded: length >> 16),
			UInt8(truncatingIfNeeded: length >> 8), UInt8(truncatingIfNeeded: length)
		] + typeBytes + payload + [
			UInt8(truncatingIfNeeded: checksum >> 24), UInt8(truncatingIfNeeded: checksum >> 16),
			UInt8(truncatingIfNeeded: checksum >> 8), UInt8(truncatingIfNeeded: checksum)
		]
	}

	private func solidImage(width: Int, height: Int, red: UInt8, green: UInt8, blue: UInt8) throws -> NSImage {
		let representation = try XCTUnwrap(NSBitmapImageRep(
			bitmapDataPlanes: nil,
			pixelsWide: width,
			pixelsHigh: height,
			bitsPerSample: 8,
			samplesPerPixel: 4,
			hasAlpha: true,
			isPlanar: false,
			colorSpaceName: .deviceRGB,
			bytesPerRow: 0,
			bitsPerPixel: 0
		))
		let bytes = try XCTUnwrap(representation.bitmapData)
		for offset in stride(from: 0, to: representation.bytesPerRow * height, by: 4) {
			bytes[offset] = red
			bytes[offset + 1] = green
			bytes[offset + 2] = blue
			bytes[offset + 3] = 0xff
		}
		let image = NSImage(size: NSSize(width: width, height: height))
		image.addRepresentation(representation)
		return image
	}

	func testNativeMnemonicDerivationMatchesRustVector() {
		let seed = NativeCrypto.deriveMasterSeed(from: phraseA)
		XCTAssertEqual(seed?.count, 96)
		XCTAssertEqual(
			seed.map { $0.map { String(format: "%02x", $0) }.joined() },
			"bfb10f6e25a8f10b85e90e25d77bb9d057f62894667a2d44dd2ca66affd1c3c380a6cced2e13e56122985171794be4326b0593621221705c8c02a4be7401264ed6ab85b75736ab59adbfcc82cef58492b4b7ed8918a7b4e5141aa596036c3abb"
		)
		XCTAssertEqual(NativeCrypto.privateKey(fromMnemonic: phraseA)?.count, 32)
	}

	func testNativeIntersectionCombinesEveryShare() throws {
		let shares = [
			Data(repeating: 0x0f, count: 32),
			Data(repeating: 0x33, count: 32),
			Data(repeating: 0x55, count: 32)
		]
		let combined = try XCTUnwrap(NativeCrypto.combineIntersectionShares(shares))
		XCTAssertEqual(combined, Data(repeating: 0x69, count: 32))
		XCTAssertNil(NativeCrypto.combineIntersectionShares([shares[0]]))
	}

	func testNativeReaderRejectsNonIntegralProtocolVersions() {
		var bits = 1.5.bitPattern.bigEndian
		let float = withUnsafeBytes(of: &bits) { Array($0) }
		let payload = [0xa2, 0x61, 0x76, 0xfb] + float + [0x68] + Array("entities".utf8) + [0x80]

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload)))
	}

	func testNativeReaderStripsTheStructurallyLocatedWebpBinding() throws {
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x80]
		let binding = superbox(withCbor: payload)
		let duplicatePrefix = [UInt8](repeating: 0, count: 4) + [
			UInt8(truncatingIfNeeded: binding.count),
			UInt8(truncatingIfNeeded: binding.count >> 8),
			UInt8(truncatingIfNeeded: binding.count >> 16),
			UInt8(truncatingIfNeeded: binding.count >> 24)
		]
		let metadata = riffChunk("XMP ", duplicatePrefix + binding)
		let expectedBase = webp(chunks: [metadata])
		let container = webp(chunks: [metadata, riffChunk("JUMB", binding)])

		let inspection = try NativeBbpReader.inspect(container)

		XCTAssertEqual(inspection.safeBaseHash, Data(SHA256.hash(data: expectedBase)))
	}

	func testNativeReaderStripsExtendedSizeHeifBindings() throws {
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x80]
		let binding = superbox(withCbor: payload)
		let fileType = box("ftyp", Array("heic".utf8) + [0, 0, 0, 0])
		let uuid: [UInt8] = [
			0x62, 0x62, 0x70, 0x2d, 0x42, 0x42, 0x50, 0x31,
			0x9c, 0x1d, 0x4e, 0x7a, 0xa5, 0x33, 0x00, 0x01
		]
		let container = Data(fileType + extendedBox("uuid", uuid + binding))

		let inspection = try NativeBbpReader.inspect(container)

		XCTAssertEqual(inspection.safeBaseHash, Data(SHA256.hash(data: Data(fileType))))
	}

	func testNativeCompositorSkipsCropsBeyondTheRasterLimit() throws {
		let base = try solidImage(width: 2, height: 2, red: 0xff, green: 0, blue: 0)
		let oversized = try solidImage(
			width: NativeBbpReader.maximumRasterDimension + 1,
			height: 1,
			red: 0,
			green: 0xff,
			blue: 0
		)
		let representation = try XCTUnwrap(oversized.representations.first as? NSBitmapImageRep)
		let pixels = try XCTUnwrap(representation.representation(using: .png, properties: [:]))
		let body = NativeBbpBody(
			x: 0,
			y: 0,
			width: 1,
			height: 1,
			epoch: 0,
			epochs: [],
			pixels: pixels,
			baseHash: Data(repeating: 0, count: 32)
		)

		let result = try XCTUnwrap(NativeImageCompositor.compose(base: base, bodies: [body]))
		let rendered = try XCTUnwrap(NSBitmapImageRep(data: try XCTUnwrap(result.tiffRepresentation)))
		let colour = try XCTUnwrap(rendered.colorAt(x: 1, y: 1)?.usingColorSpace(.deviceRGB))

		XCTAssertGreaterThan(colour.redComponent, 0.9)
		XCTAssertLessThan(colour.greenComponent, 0.3)
	}

	func testNativeReaderRejectsDuplicateMapKeys() {
		let payload = [0xa3, 0x61, 0x76, 0x01, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x80]

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload)))
	}

	func testNativeReaderRejectsMalformedOuterEntities() {
		let malformedEntity = [0xa1, 0x64] + Array("kind".utf8) + [0x66] + Array("region".utf8)
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x81] + malformedEntity

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload)))
	}

	func testNativeReaderSkipsUnknownEntityKinds() throws {
		let entity: [UInt8] = [
			0xa3,
			0x64, 0x6b, 0x69, 0x6e, 0x64,
			0x6b, 0x66, 0x75, 0x74, 0x75, 0x72, 0x65, 0x2d, 0x6b, 0x69, 0x6e, 0x64,
			0x64, 0x62, 0x6f, 0x64, 0x79, 0x40,
			0x65, 0x77, 0x72, 0x61, 0x70, 0x73, 0x80
		]
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x81] + entity

		let inspection = try NativeBbpReader.inspect(jpeg(withCbor: payload))

		XCTAssertEqual(inspection.entities.count, 0)
	}

	func testNativeReaderRejectsDuplicateJpegFragmentSequences() throws {
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x80]
		let binding = superbox(withCbor: payload)
		let midpoint = binding.count / 2
		let first = jpegFragment(sequence: 0, count: 2, payload: Array(binding[..<midpoint]))
		let second = jpegFragment(sequence: 1, count: 2, payload: Array(binding[midpoint...]))
		let container = Data([0xff, 0xd8] + first + first + second + [0xff, 0xd9])

		let inspection = try NativeBbpReader.inspect(container)

		XCTAssertFalse(inspection.isBbp)
	}

	func testNativeReaderRejectsPngBindingsWithInvalidCrc() throws {
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x80]
		var binding = pngChunk("bBPj", superbox(withCbor: payload))
		binding[binding.count - 1] ^= 0xff
		let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
		let container = Data(signature + binding + pngChunk("IEND", []))

		let inspection = try NativeBbpReader.inspect(container)

		XCTAssertFalse(inspection.isBbp)
	}

	func testNativeReaderRejectsOutOfBoundsEntityGeometry() {
		let body = [
			0xa4,
			0x64, 0x62, 0x62, 0x6f, 0x78,
			0xa4,
			0x61, 0x78, 0x00,
			0x61, 0x79, 0x00,
			0x65, 0x77, 0x69, 0x64, 0x74, 0x68, 0x02,
			0x66, 0x68, 0x65, 0x69, 0x67, 0x68, 0x74, 0x01,
			0x65, 0x65, 0x70, 0x6f, 0x63, 0x68, 0x00,
			0x66, 0x70, 0x69, 0x78, 0x65, 0x6c, 0x73, 0x40,
			0x68, 0x62, 0x61, 0x73, 0x65, 0x48, 0x61, 0x73, 0x68,
			0x58, 0x20
		] + Array(repeating: UInt8(0), count: 32)

		XCTAssertThrowsError(try NativeBbpReader.decodeBody(Data(body), kind: "region", wrapCount: 1))
	}

	func testNativeReaderRejectsProtocolIntegersBeyondTheSafeRange() {
		let body = [
			0xa4,
			0x64, 0x62, 0x62, 0x6f, 0x78,
			0xa4,
			0x61, 0x78, 0x00,
			0x61, 0x79, 0x00,
			0x65, 0x77, 0x69, 0x64, 0x74, 0x68, 0x01,
			0x66, 0x68, 0x65, 0x69, 0x67, 0x68, 0x74, 0x01,
			0x65, 0x65, 0x70, 0x6f, 0x63, 0x68,
			0x1b, 0x00, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
			0x66, 0x70, 0x69, 0x78, 0x65, 0x6c, 0x73, 0x40,
			0x68, 0x62, 0x61, 0x73, 0x65, 0x48, 0x61, 0x73, 0x68,
			0x58, 0x20
		] + Array(repeating: UInt8(0), count: 32)

		XCTAssertThrowsError(try NativeBbpReader.decodeBody(Data(body), kind: "region", wrapCount: 1))
	}

	func testNativeCborRejectsOversizedCollectionsBeforeReadingItems() {
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x99, 0x27, 0x11]

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload))) { error in
			XCTAssertTrue(error.localizedDescription.contains("too many items"))
		}
	}

	func testNativeReaderRejectsExcessiveEntityCounts() {
		let entities = [0x99, 0x01, 0x01] + Array(repeating: UInt8(0xa0), count: 257)
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + entities

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload))) { error in
			XCTAssertTrue(error.localizedDescription.contains("entity limit"))
		}
	}

	func testNativeReaderRejectsExcessiveWrapCounts() {
		let canonicalWrap: [UInt8] = [0x59, 0x04, 0xa9, 0x01] + Array(repeating: 0, count: 1_192)
		let repeatedWraps = Array(repeating: canonicalWrap, count: 17).reduce(into: [UInt8]()) {
			$0.append(contentsOf: $1)
		}
		let entity = [
			0xa3,
			0x64, 0x6b, 0x69, 0x6e, 0x64,
			0x66, 0x72, 0x65, 0x67, 0x69, 0x6f, 0x6e,
			0x64, 0x62, 0x6f, 0x64, 0x79, 0x40,
			0x65, 0x77, 0x72, 0x61, 0x70, 0x73, 0x91
		] + repeatedWraps
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x81] + entity

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload))) { error in
			XCTAssertTrue(error.localizedDescription.contains("wrap limit"))
		}
	}

	func testNativeReaderRejectsUnknownWrapVersions() {
		let wrap = [0x59, 0x04, 0xa9, 0x02] + Array(repeating: UInt8(0), count: 1_192)
		let entity = [
			0xa3,
			0x64, 0x6b, 0x69, 0x6e, 0x64,
			0x66, 0x72, 0x65, 0x67, 0x69, 0x6f, 0x6e,
			0x64, 0x62, 0x6f, 0x64, 0x79, 0x40,
			0x65, 0x77, 0x72, 0x61, 0x70, 0x73, 0x81
		] + wrap
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x81] + entity

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload))) { error in
			XCTAssertTrue(error.localizedDescription.contains("envelope version"))
		}
	}

	func testNativeReaderRejectsNonCanonicalWrapLengths() {
		let wrap = [0x59, 0x04, 0xaa, 0x01] + Array(repeating: UInt8(0), count: 1_193)
		let entity = [
			0xa3,
			0x64, 0x6b, 0x69, 0x6e, 0x64,
			0x66, 0x72, 0x65, 0x67, 0x69, 0x6f, 0x6e,
			0x64, 0x62, 0x6f, 0x64, 0x79, 0x40,
			0x65, 0x77, 0x72, 0x61, 0x70, 0x73, 0x81
		] + wrap
		let payload = [0xa2, 0x61, 0x76, 0x01, 0x68] + Array("entities".utf8) + [0x81] + entity

		XCTAssertThrowsError(try NativeBbpReader.inspect(jpeg(withCbor: payload))) { error in
			XCTAssertTrue(error.localizedDescription.contains("exactly 1193 bytes"))
		}
	}

	func testFixtureStaysMaskedUntilNativeKeysAreLoaded() throws {
		let fixtureURL = try XCTUnwrap(Bundle.module.url(
			forResource: "native-fixture",
			withExtension: "jpg",
			subdirectory: "Fixtures"
		))
		let model = PreviewModel()

		model.load(fixtureURL)
		XCTAssertEqual(model.state.entityCount, 3)
		XCTAssertEqual(model.state.entities.filter { $0.kind == "region" }.count, 2)
		XCTAssertEqual(model.state.entities.filter { $0.kind == "intersection" }.count, 1)
		XCTAssertEqual(model.state.openedEntities, 0)
		XCTAssertNotNil(model.baseImage)

		model.recoveryPhrase = phraseA
		model.useRecoveryPhrase()
		XCTAssertNil(model.recoveryPhraseError)
		XCTAssertEqual(model.state.openedEntities, 1)

		model.recoveryPhrase = phraseB
		model.useRecoveryPhrase()
		XCTAssertEqual(model.state.openedEntities, 2)

		model.recoveryPhrase = phraseC
		model.useRecoveryPhrase()
		XCTAssertEqual(model.state.openedEntities, 3)
		XCTAssertTrue(model.privateKeys.allSatisfy(\.isDerived))
	}

	func testNativeViewerRejectsCropsAfterSafeBaseTampering() throws {
		let fixtureURL = try XCTUnwrap(Bundle.module.url(
			forResource: "native-fixture",
			withExtension: "jpg",
			subdirectory: "Fixtures"
		))
		var bytes = [UInt8](try Data(contentsOf: fixtureURL))
		let marker = try XCTUnwrap((2..<(bytes.count - 5)).first { bytes[$0] == 0xff && bytes[$0 + 1] == 0xe0 })
		bytes[marker + 4] ^= 0xff
		let temporaryURL = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
		try Data(bytes).write(to: temporaryURL)
		defer { try? FileManager.default.removeItem(at: temporaryURL) }

		let model = PreviewModel()
		model.load(temporaryURL)
		model.recoveryPhrase = phraseA
		model.useRecoveryPhrase()

		XCTAssertEqual(model.state.kind, .bbp)
		XCTAssertEqual(model.state.openedEntities, 0)
	}
}
