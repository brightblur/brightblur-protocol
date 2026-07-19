import CryptoKit
import Foundation

enum NativeBbpCarrier: String {
	case webp
	case jpeg
	case png
	case heif
}

struct NativeBbpEntity: Identifiable {
	let id = UUID()
	let kind: String
	let body: Data
	let wraps: [Data]

	var wrapCount: Int { wraps.count }
}

struct NativeBbpBody {
	let x: Double
	let y: Double
	let width: Double
	let height: Double
	let epoch: Int?
	let epochs: [Int]
	let pixels: Data
	let baseHash: Data
}

struct NativeBbpInspection {
	let carrier: NativeBbpCarrier?
	let version: Int?
	let entities: [NativeBbpEntity]
	let safeBaseHash: Data?

	var isBbp: Bool { carrier != nil && version != nil }
}

enum NativeBbpError: LocalizedError {
	case malformed(String)

	var errorDescription: String? {
		switch self {
		case .malformed(let message): return message
		}
	}
}

private enum NativeCborValue {
	case number(Double)
	case bytes(Data)
	case text(String)
	case array([NativeCborValue])
	case map([String: NativeCborValue])
	case boolean(Bool)
	case null
}

private struct NativeByteReader {
	let bytes: [UInt8]
	var offset = 0

	init(_ data: Data) { bytes = Array(data) }

	mutating func readByte() throws -> UInt8 {
		guard offset < bytes.count else { throw NativeBbpError.malformed("Unexpected end of BBP metadata.") }
		defer { offset += 1 }
		return bytes[offset]
	}

	mutating func readBytes(_ count: Int) throws -> [UInt8] {
		guard count >= 0, offset <= bytes.count - count else {
			throw NativeBbpError.malformed("BBP metadata contains a truncated value.")
		}
		let result = Array(bytes[offset..<(offset + count)])
		offset += count
		return result
	}

	mutating func readUInt16() throws -> UInt64 {
		let b = try readBytes(2)
		return UInt64(b[0]) << 8 | UInt64(b[1])
	}

	mutating func readUInt32() throws -> UInt64 {
		let b = try readBytes(4)
		return UInt64(b[0]) << 24 | UInt64(b[1]) << 16 | UInt64(b[2]) << 8 | UInt64(b[3])
	}

	mutating func readUInt64() throws -> UInt64 {
		let b = try readBytes(8)
		return b.reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
	}
}

private struct NativeCborDecoder {
	private static let maximumBytes = 20 * 1024 * 1024
	private static let maximumCollectionItems = 10_000
	private var reader: NativeByteReader

	init(_ data: Data) { reader = NativeByteReader(data) }

	mutating func decode() throws -> NativeCborValue {
		let value = try decodeValue(depth: 0)
		guard reader.offset == reader.bytes.count else {
			throw NativeBbpError.malformed("BBP metadata has trailing bytes.")
		}
		return value
	}

	private mutating func decodeValue(depth: Int) throws -> NativeCborValue {
		guard depth <= 64 else { throw NativeBbpError.malformed("BBP metadata is nested too deeply.") }
		let initial = try reader.readByte()
		let major = initial >> 5
		let additional = initial & 0x1f

		if major == 7 {
			switch additional {
			case 20: return .boolean(false)
			case 21: return .boolean(true)
				case 22, 23: return .null
				case 26:
					throw NativeBbpError.malformed("CBOR binary32 numbers are not part of the BBP profile.")
			case 27:
				return .number(Double(bitPattern: try reader.readUInt64()))
			default: throw NativeBbpError.malformed("Unsupported CBOR simple value.")
			}
		}

		let argument = try readArgument(additional)
		switch major {
		case 0: return .number(Double(argument))
		case 1: return .number(-1 - Double(argument))
		case 2: return .bytes(Data(try reader.readBytes(try checkedByteCount(argument))))
		case 3:
			let bytes = try reader.readBytes(try checkedByteCount(argument))
			guard let text = String(bytes: bytes, encoding: .utf8) else {
				throw NativeBbpError.malformed("BBP metadata contains invalid UTF-8.")
			}
			return .text(text)
		case 4:
			var values: [NativeCborValue] = []
			let count = try checkedCollectionCount(argument)
			for _ in 0..<count { values.append(try decodeValue(depth: depth + 1)) }
			return .array(values)
			case 5:
				var values: [String: NativeCborValue] = [:]
			let count = try checkedCollectionCount(argument)
			for _ in 0..<count {
					guard case .text(let key) = try decodeValue(depth: depth + 1) else {
					throw NativeBbpError.malformed("BBP metadata maps must use text keys.")
					}
					guard values[key] == nil else {
						throw NativeBbpError.malformed("BBP metadata contains a duplicate map key.")
					}
					values[key] = try decodeValue(depth: depth + 1)
			}
			return .map(values)
		default: throw NativeBbpError.malformed("Unsupported CBOR value in BBP metadata.")
		}
	}

	private mutating func readArgument(_ additional: UInt8) throws -> UInt64 {
		switch additional {
		case 0...23: return UInt64(additional)
			case 24:
				let value = UInt64(try reader.readByte())
				guard value >= 24 else { throw NativeBbpError.malformed("CBOR argument does not use its shortest head.") }
				return value
			case 25:
				let value = try reader.readUInt16()
				guard value > UInt8.max else { throw NativeBbpError.malformed("CBOR argument does not use its shortest head.") }
				return value
			case 26:
				let value = try reader.readUInt32()
				guard value > UInt16.max else { throw NativeBbpError.malformed("CBOR argument does not use its shortest head.") }
				return value
			case 27:
				let value = try reader.readUInt64()
				guard value > UInt32.max else { throw NativeBbpError.malformed("CBOR argument does not use its shortest head.") }
				return value
		default: throw NativeBbpError.malformed("Indefinite-length CBOR is not supported.")
		}
	}

	private func checkedByteCount(_ value: UInt64) throws -> Int {
		guard value <= UInt64(Int.max), value <= Self.maximumBytes else {
			throw NativeBbpError.malformed("BBP metadata value is too large.")
		}
		return Int(value)
	}

	private func checkedCollectionCount(_ value: UInt64) throws -> Int {
		guard value <= UInt64(Self.maximumCollectionItems) else {
			throw NativeBbpError.malformed("BBP metadata collection contains too many items.")
		}
		return Int(value)
	}
}

enum NativeBbpReader {
	static let maximumContainerBytes = 32 * 1024 * 1024
	static let maximumEntities = 256
	static let maximumWrapsPerEntity = 16
	static let wrapBytes = 1_193
	static let maximumCandidateKeys = 32
	static let maximumUnwrapAttempts = 4096
	static let maximumEntityPixelBytes = 8 * 1024 * 1024
	static let maximumRasterDimension = 16_384
	static let maximumRasterPixels = 64 * 1024 * 1024
	private static let bbpUUID: [UInt8] = [
		0x62, 0x62, 0x70, 0x2d, 0x42, 0x42, 0x50, 0x31,
		0x9c, 0x1d, 0x4e, 0x7a, 0xa5, 0x33, 0x00, 0x01
	]
	private static let jpegMagic = Array("BBPJ".utf8)
	private static let heifBrands: Set<String> = ["heic", "heix", "hevc", "hevx", "mif1", "msf1"]

	static func inspect(_ data: Data) throws -> NativeBbpInspection {
		guard data.count <= maximumContainerBytes else {
			throw NativeBbpError.malformed("The image exceeds the BBP container byte limit.")
		}
		let bytes = Array(data)
		guard let carrier = detectCarrier(bytes), let superbox = findSuperbox(bytes, carrier: carrier) else {
			return NativeBbpInspection(carrier: nil, version: nil, entities: [], safeBaseHash: nil)
		}
		guard let cbor = readCbor(from: superbox) else {
			throw NativeBbpError.malformed("A BBP carrier was found, but its JUMBF payload is invalid.")
		}
		var decoder = NativeCborDecoder(cbor)
		guard case .map(let payload) = try decoder.decode(),
			  let version = protocolInteger(payload["v"]),
			  version == 1,
			  case .array(let rawEntities) = payload["entities"] else {
			throw NativeBbpError.malformed("BBP payload does not contain a valid entity list.")
		}
		guard rawEntities.count <= maximumEntities else {
			throw NativeBbpError.malformed("BBP payload exceeds the encrypted-entity limit.")
		}

		var entities: [NativeBbpEntity] = []
		for raw in rawEntities {
			guard case .map(let entity) = raw,
				  case .text(let kind) = entity["kind"],
				  case .bytes(let body) = entity["body"],
				  case .array(let rawWraps) = entity["wraps"] else {
				throw NativeBbpError.malformed("BBP payload contains a malformed outer entity.")
			}
			var wraps: [Data] = []
			for rawWrap in rawWraps {
				guard case .bytes(let wrap) = rawWrap else {
					throw NativeBbpError.malformed("BBP payload contains a malformed recipient wrap.")
				}
				guard wrap.count == wrapBytes else {
					throw NativeBbpError.malformed("BBP recipient wrap must be exactly 1193 bytes.")
				}
				guard wrap.first == 0x01 else {
					throw NativeBbpError.malformed("BBP recipient wrap uses an unsupported envelope version.")
				}
				wraps.append(wrap)
			}
			guard wraps.count <= maximumWrapsPerEntity else {
				throw NativeBbpError.malformed("BBP entity exceeds the recipient-wrap limit.")
			}
			guard (kind == "region" && !wraps.isEmpty) || (kind == "intersection" && wraps.count >= 2) else {
				throw NativeBbpError.malformed("BBP entity has an invalid kind or wrap count.")
			}
			entities.append(NativeBbpEntity(kind: kind, body: body, wraps: wraps))
		}
		let safeBase = stripBinding(bytes, carrier: carrier, superbox: superbox)
		let safeBaseHash = Data(SHA256.hash(data: Data(safeBase)))
		return NativeBbpInspection(carrier: carrier, version: version, entities: entities, safeBaseHash: safeBaseHash)
	}

	static func decodeBody(_ data: Data, kind: String, wrapCount: Int) throws -> NativeBbpBody {
		var decoder = NativeCborDecoder(data)
		guard case .map(let body) = try decoder.decode(),
			  case .map(let bbox) = body["bbox"],
			  let x = number(bbox["x"]),
			  let y = number(bbox["y"]),
			  let width = number(bbox["width"]),
			  let height = number(bbox["height"]),
			  case .bytes(let pixels) = body["pixels"], pixels.count <= maximumEntityPixelBytes,
			  case .bytes(let baseHash) = body["baseHash"],
			  baseHash.count == 32,
			  validBoundingBox(x: x, y: y, width: width, height: height) else {
			throw NativeBbpError.malformed("Encrypted BBP entity body is malformed.")
		}
		switch kind {
		case "region":
			guard let epoch = protocolInteger(body["epoch"]) else {
				throw NativeBbpError.malformed("Encrypted BBP region metadata is malformed.")
			}
			return NativeBbpBody(x: x, y: y, width: width, height: height, epoch: epoch, epochs: [], pixels: pixels, baseHash: baseHash)
		case "intersection":
			guard let epochs = numbers(body["epochs"]),
				  epochs.count >= 2,
				  epochs.count == wrapCount else {
				throw NativeBbpError.malformed("Encrypted BBP intersection metadata is malformed.")
			}
			return NativeBbpBody(x: x, y: y, width: width, height: height, epoch: nil, epochs: epochs, pixels: pixels, baseHash: baseHash)
		default:
			throw NativeBbpError.malformed("Encrypted BBP entity kind is unsupported.")
		}
	}

	private static func validBoundingBox(x: Double, y: Double, width: Double, height: Double) -> Bool {
		x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 && y + height <= 1
	}

	private static func number(_ value: NativeCborValue?) -> Double? {
		guard case .number(let number) = value else { return nil }
		return number.isFinite ? number : nil
	}

	private static func protocolInteger(_ value: NativeCborValue?) -> Int? {
		guard let value = number(value), value >= 0, value.rounded(.towardZero) == value,
			  value <= Double(Int.max) else { return nil }
		return Int(value)
	}

	private static func numbers(_ value: NativeCborValue?) -> [Int]? {
		guard case .array(let values) = value else { return nil }
		let decoded = values.compactMap { protocolInteger($0) }
		return decoded.count == values.count ? decoded : nil
	}

	private static func detectCarrier(_ bytes: [UInt8]) -> NativeBbpCarrier? {
		if bytes.count >= 12, ascii(bytes, at: 0, equals: "RIFF"), ascii(bytes, at: 8, equals: "WEBP") { return .webp }
		if bytes.count >= 2, bytes[0] == 0xff, bytes[1] == 0xd8 { return .jpeg }
		if bytes.count >= 8, Array(bytes.prefix(8)) == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] { return .png }
		return isHeif(bytes) ? .heif : nil
	}

	private static func findSuperbox(_ bytes: [UInt8], carrier: NativeBbpCarrier) -> [UInt8]? {
		switch carrier {
		case .webp: return findWebpSuperbox(bytes)
		case .jpeg: return findJpegSuperbox(bytes)
		case .png: return findPngSuperbox(bytes)
		case .heif: return findHeifSuperbox(bytes)
		}
	}

	private static func stripBinding(_ bytes: [UInt8], carrier: NativeBbpCarrier, superbox: [UInt8]) -> [UInt8] {
		if carrier == .jpeg {
			let stripped = stripFragmentedJpegBinding(bytes)
			if stripped.count != bytes.count { return stripped }
		}
		guard let payloadRange = bytes.firstRange(of: superbox) else { return bytes }
		var removal: Range<Int>
		switch carrier {
		case .webp:
			guard payloadRange.lowerBound >= 8 else { return bytes }
			let start = payloadRange.lowerBound - 8
			let payloadLength = Int(readUInt32LE(bytes, start + 4))
			removal = start..<(payloadRange.lowerBound + payloadLength + (payloadLength & 1))
		case .png:
			guard payloadRange.lowerBound >= 8 else { return bytes }
			removal = (payloadRange.lowerBound - 8)..<(payloadRange.upperBound + 4)
		case .heif:
			guard payloadRange.lowerBound >= 24 else { return bytes }
			let start = payloadRange.lowerBound - 24
			let size = Int(readUInt32BE(bytes, start))
			removal = start..<(start + size)
		case .jpeg:
			if payloadRange.count == superbox.count, payloadRange.lowerBound >= 4,
			   bytes[payloadRange.lowerBound - 4] == 0xff, bytes[payloadRange.lowerBound - 3] == 0xeb {
				removal = (payloadRange.lowerBound - 4)..<payloadRange.upperBound
			} else {
				return stripFragmentedJpegBinding(bytes)
			}
		}
		var result = bytes
		result.removeSubrange(removal)
		if carrier == .webp {
			let length = UInt32(result.count - 8)
			result[4] = UInt8(length)
			result[5] = UInt8(length >> 8)
			result[6] = UInt8(length >> 16)
			result[7] = UInt8(length >> 24)
		}
		return result
	}

	private static func stripFragmentedJpegBinding(_ bytes: [UInt8]) -> [UInt8] {
		var ranges: [Range<Int>] = []
		var offset = 2
		while offset + 4 <= bytes.count {
			let start = offset
			guard bytes[offset] == 0xff else { break }
			while offset < bytes.count && bytes[offset] == 0xff { offset += 1 }
			guard offset < bytes.count else { break }
			let marker = bytes[offset]
			offset += 1
			if marker == 0xda || marker == 0xd9 { break }
			if marker == 0x01 || (0xd0...0xd9).contains(marker) { continue }
			guard offset + 2 <= bytes.count else { break }
			let length = Int(readUInt16BE(bytes, offset))
			guard length >= 2, offset <= bytes.count - length else { break }
			let payloadStart = offset + 2
			let end = offset + length
			if marker == 0xeb, end - payloadStart >= 9,
			   Array(bytes[payloadStart..<(payloadStart + 4)]) == jpegMagic,
			   bytes[payloadStart + 4] == 1 {
				ranges.append(start..<end)
			}
			offset = end
		}
		var result = bytes
		for range in ranges.reversed() { result.removeSubrange(range) }
		return result
	}

	private static func readCbor(from superbox: [UInt8]) -> Data? {
		guard let top = readBox(superbox, at: 0), top.type == "jumb" else { return nil }
		var offset = 0
		var uuidMatches = false
		var cbor: Data?
		while offset + 8 <= top.content.count {
			guard let child = readBox(top.content, at: offset) else { break }
			if child.type == "jumd" { uuidMatches = child.content.count >= 16 && Array(child.content.prefix(16)) == bbpUUID }
			if child.type == "cbor" { cbor = Data(child.content) }
			offset = child.end
		}
		return uuidMatches ? cbor : nil
	}

	private static func readBox(_ bytes: [UInt8], at offset: Int) -> (type: String, content: [UInt8], end: Int)? {
		guard offset >= 0, offset + 8 <= bytes.count else { return nil }
		let length = Int(readUInt32BE(bytes, offset))
		guard length >= 8, offset <= bytes.count - length else { return nil }
		return (String(bytes: bytes[(offset + 4)..<(offset + 8)], encoding: .ascii) ?? "", Array(bytes[(offset + 8)..<(offset + length)]), offset + length)
	}

	private static func findWebpSuperbox(_ bytes: [UInt8]) -> [UInt8]? {
		guard bytes.count >= 12 else { return nil }
		let bodyLength = Int(readUInt32LE(bytes, 4))
		guard bodyLength == bytes.count - 8 else { return nil }
		var offset = 12
		while offset + 8 <= bytes.count {
			let length = Int(readUInt32LE(bytes, offset + 4))
			let payloadStart = offset + 8
			guard length >= 0, payloadStart <= bytes.count - length else { return nil }
			if ascii(bytes, at: offset, equals: "JUMB") {
				let payload = Array(bytes[payloadStart..<(payloadStart + length)])
				if readCbor(from: payload) != nil { return payload }
			}
			offset = payloadStart + length + (length & 1)
		}
		return nil
	}

	private static func findPngSuperbox(_ bytes: [UInt8]) -> [UInt8]? {
		var offset = 8
		while offset + 12 <= bytes.count {
			let length = Int(readUInt32BE(bytes, offset))
			let dataStart = offset + 8
			let dataEnd = dataStart + length
			guard length >= 0, dataEnd <= bytes.count - 4 else { return nil }
			let typeStart = offset + 4
			if ascii(bytes, at: typeStart, equals: "bBPj") {
				let payload = Array(bytes[dataStart..<dataEnd])
				if readCbor(from: payload) != nil { return payload }
			}
			if ascii(bytes, at: typeStart, equals: "IEND") { break }
			offset = dataEnd + 4
		}
		return nil
	}

	private static func findJpegSuperbox(_ bytes: [UInt8]) -> [UInt8]? {
		guard bytes.count >= 2 else { return nil }
		var offset = 2
		var fragments: [Int: [UInt8]] = [:]
		var fragmentCount: Int?
		while offset + 1 < bytes.count {
			guard bytes[offset] == 0xff else { return nil }
			while offset < bytes.count && bytes[offset] == 0xff { offset += 1 }
			guard offset < bytes.count else { return nil }
			let marker = bytes[offset]
			offset += 1
			if marker == 0xda || marker == 0xd9 { break }
			if marker == 0x01 || (0xd0...0xd9).contains(marker) { continue }
			guard offset + 2 <= bytes.count else { return nil }
			let length = Int(readUInt16BE(bytes, offset))
			guard length >= 2, offset <= bytes.count - length else { return nil }
			let payloadStart = offset + 2
			let payloadEnd = offset + length
			if marker == 0xeb {
				let payload = Array(bytes[payloadStart..<payloadEnd])
				if readCbor(from: payload) != nil { return payload }
				if payload.count >= 9, Array(payload.prefix(4)) == jpegMagic, payload[4] == 1 {
					let sequence = Int(readUInt16BE(payload, 5))
					let count = Int(readUInt16BE(payload, 7))
					if count > 0 && sequence < count {
						if fragmentCount == nil { fragmentCount = count }
						if fragmentCount == count { fragments[sequence] = Array(payload[9...]) }
					}
				}
			}
			offset = payloadEnd
		}
		guard let count = fragmentCount, fragments.count == count else { return nil }
		var result: [UInt8] = []
		for index in 0..<count {
			guard let fragment = fragments[index] else { return nil }
			result.append(contentsOf: fragment)
		}
		return readCbor(from: result) == nil ? nil : result
	}

	private static func findHeifSuperbox(_ bytes: [UInt8]) -> [UInt8]? {
		var offset = 0
		while offset + 8 <= bytes.count {
			let start = offset
			let size32 = readUInt32BE(bytes, offset)
			let type = String(bytes: bytes[(offset + 4)..<(offset + 8)], encoding: .ascii) ?? ""
			let header: Int
			let end: Int
			if size32 == 1 {
				guard start + 16 <= bytes.count else { return nil }
				let extended = readUInt64BE(bytes, start + 8)
				guard extended >= 16, extended <= UInt64(Int.max) else { return nil }
				header = 16
				end = start + Int(extended)
			} else if size32 == 0 {
				header = 8
				end = bytes.count
			} else {
				guard size32 >= 8 else { return nil }
				header = 8
				end = start + Int(size32)
			}
			guard end > start, end <= bytes.count else { return nil }
			if type == "uuid", end >= start + header + 16, Array(bytes[(start + header)..<(start + header + 16)]) == bbpUUID {
				let payload = Array(bytes[(start + header + 16)..<end])
				if readCbor(from: payload) != nil { return payload }
			}
			if type == "jumb" {
				let payload = Array(bytes[start..<end])
				if readCbor(from: payload) != nil { return payload }
			}
			offset = end
		}
		return nil
	}

	private static func isHeif(_ bytes: [UInt8]) -> Bool {
		guard bytes.count >= 16, ascii(bytes, at: 4, equals: "ftyp") else { return false }
		let size32 = readUInt32BE(bytes, 0)
		let header = size32 == 1 ? 16 : 8
		let boxEnd: Int
		if size32 == 0 {
			boxEnd = bytes.count
		} else if size32 == 1 {
			guard bytes.count >= 16 else { return false }
			let size64 = readUInt64BE(bytes, 8)
			guard size64 <= UInt64(bytes.count), size64 >= 16 else { return false }
			boxEnd = Int(size64)
		} else {
			guard size32 >= 8 else { return false }
			boxEnd = min(bytes.count, Int(size32))
		}
		guard boxEnd >= header else { return false }
		var offset = header
		while offset + 4 <= boxEnd {
			let brand = String(bytes: bytes[offset..<(offset + 4)], encoding: .ascii) ?? ""
			if heifBrands.contains(brand) { return true }
			offset += 4
		}
		return false
	}

	private static func ascii(_ bytes: [UInt8], at offset: Int, equals value: String) -> Bool {
		let expected = Array(value.utf8)
		guard offset >= 0, offset <= bytes.count - expected.count else { return false }
		return Array(bytes[offset..<(offset + expected.count)]) == expected
	}

	private static func readUInt16BE(_ bytes: [UInt8], _ offset: Int) -> UInt16 {
		UInt16(bytes[offset]) << 8 | UInt16(bytes[offset + 1])
	}

	private static func readUInt32BE(_ bytes: [UInt8], _ offset: Int) -> UInt32 {
		UInt32(bytes[offset]) << 24 | UInt32(bytes[offset + 1]) << 16 | UInt32(bytes[offset + 2]) << 8 | UInt32(bytes[offset + 3])
	}

	private static func readUInt32LE(_ bytes: [UInt8], _ offset: Int) -> UInt32 {
		UInt32(bytes[offset]) | UInt32(bytes[offset + 1]) << 8 | UInt32(bytes[offset + 2]) << 16 | UInt32(bytes[offset + 3]) << 24
	}

	private static func readUInt64BE(_ bytes: [UInt8], _ offset: Int) -> UInt64 {
		(0..<8).reduce(UInt64(0)) { result, index in
			(result << 8) | UInt64(bytes[offset + index])
		}
	}
}
