import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct PrivateKeyEntry: Identifiable {
	let id = UUID()
	var value = ""
	var data: Data?

	init(value: String = "", data: Data? = nil) {
		self.value = value
		self.data = data
	}

	var isDerived: Bool { data != nil }
}

enum NativePreviewKind {
	case empty
	case normal
	case bbp
	case error
}

struct NativePreviewState {
	var kind: NativePreviewKind = .empty
	var message = "Choose an image to begin."
	var version: Int?
	var openedEntities = 0
	var entityCount = 0
	var entities: [NativeBbpEntity] = []
	var safeBaseHash: Data?
}

@MainActor
final class PreviewModel: ObservableObject {
	@Published var fileName = ""
	@Published private(set) var baseImage: NSImage?
	@Published private(set) var previewImage: NSImage?
	@Published var privateKeys: [PrivateKeyEntry] = []
	@Published var recoveryPhrase = ""
	@Published private(set) var recoveryPhraseError: String?
	@Published private(set) var state = NativePreviewState()

	var statusText: String {
		switch state.kind {
		case .empty: return state.message
		case .normal: return "Plain image · no encrypted regions"
		case .bbp:
			let version = state.version.map { "BBP v\($0)" } ?? "BBP"
			return "\(version) · \(state.openedEntities) of \(state.entityCount) entities open"
		case .error: return state.message
		}
	}

	var isError: Bool { state.kind == .error }

	func openFile() {
		let panel = NSOpenPanel()
		panel.allowedContentTypes = [.image, UTType(filenameExtension: "bbp", conformingTo: .data)].compactMap { $0 }
		panel.allowsMultipleSelection = false
		panel.canChooseDirectories = false
		guard panel.runModal() == .OK, let url = panel.url else { return }
		load(url)
	}

	func load(_ url: URL) {
		do {
			let fileSize = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
			guard fileSize <= NativeBbpReader.maximumContainerBytes else {
				throw NativeBbpError.malformed("The image exceeds the BBP container byte limit.")
			}
			let data = try Data(contentsOf: url)
			guard data.count <= NativeBbpReader.maximumContainerBytes else {
				throw NativeBbpError.malformed("The image exceeds the BBP container byte limit.")
			}
			guard let image = NSImage(data: data) else {
				throw NativeBbpError.malformed("AppKit could not decode this image carrier.")
			}
			guard Self.acceptableRaster(image) else {
				throw NativeBbpError.malformed("The decoded image exceeds the BBP raster limit.")
			}
			fileName = url.lastPathComponent
			baseImage = image
			previewImage = image
			clearStoredPrivateKeys()
			let inspection = try NativeBbpReader.inspect(data)
			if inspection.isBbp {
				state = NativePreviewState(
					kind: .bbp,
					message: "BBP metadata loaded natively.",
					version: inspection.version,
					openedEntities: 0,
					entityCount: inspection.entities.count,
					entities: inspection.entities,
					safeBaseHash: inspection.safeBaseHash
				)
			} else {
				state = NativePreviewState(kind: .normal, message: "Plain image loaded natively.")
			}
			refreshKeys()
		} catch {
			baseImage = nil
			previewImage = nil
			state = NativePreviewState(kind: .error, message: error.localizedDescription)
		}
	}

	func addKey() {
		guard privateKeys.count < NativeBbpReader.maximumCandidateKeys else { return }
		privateKeys.append(PrivateKeyEntry())
		refreshKeys()
	}

	func useRecoveryPhrase() {
		guard privateKeys.count < NativeBbpReader.maximumCandidateKeys else {
			recoveryPhraseError = "The viewer accepts at most 32 private keys."
			return
		}
		guard let privateKey = NativeCrypto.privateKey(fromMnemonic: recoveryPhrase) else {
			recoveryPhraseError = "Could not derive a private key from that phrase."
			return
		}
		privateKeys.append(PrivateKeyEntry(data: privateKey))
		recoveryPhrase = ""
		recoveryPhraseError = nil
		refreshKeys()
	}

	func removeKey(_ id: UUID) {
		if let index = privateKeys.firstIndex(where: { $0.id == id }), var data = privateKeys[index].data {
			data.resetBytes(in: 0..<data.count)
			privateKeys[index].data = data
		}
		privateKeys.removeAll { $0.id == id }
		refreshKeys()
	}

	func refreshKeys() {
		guard state.kind == .bbp else {
			previewImage = baseImage
			return
		}
		var keys = privateKeys.prefix(NativeBbpReader.maximumCandidateKeys).compactMap { $0.data ?? NativeCrypto.privateKey(from: $0.value) }
		defer {
			for index in keys.indices { keys[index].resetBytes(in: 0..<keys[index].count) }
		}
		var unwrapAttempts = 0
		let openedBodies = state.entities.compactMap { entity -> NativeBbpBody? in
			if entity.kind == "intersection" {
				return openIntersectionBody(entity, keys: keys, attempts: &unwrapAttempts)
			}
			return entity.kind == "region" ? openRegionBody(entity, keys: keys, attempts: &unwrapAttempts) : nil
		}
		state.openedEntities = openedBodies.count
		previewImage = NativeImageCompositor.compose(base: baseImage, bodies: openedBodies)
	}

	private func openWrap(_ wrap: Data, keys: [Data], attempts: inout Int) -> Data? {
		for key in keys {
			guard attempts < NativeBbpReader.maximumUnwrapAttempts else { return nil }
			attempts += 1
			if let contentKey = NativeCrypto.decryptWrap(wrap, privateKey: key) { return contentKey }
		}
		return nil
	}

	private func openRegionBody(_ entity: NativeBbpEntity, keys: [Data], attempts: inout Int) -> NativeBbpBody? {
		for wrap in entity.wraps {
			guard var contentKey = openWrap(wrap, keys: keys, attempts: &attempts) else { continue }
			defer { contentKey.resetBytes(in: 0..<contentKey.count) }
			if let body = decryptBody(entity, contentKey: contentKey) { return body }
		}
		return nil
	}

	private func openIntersectionBody(_ entity: NativeBbpEntity, keys: [Data], attempts: inout Int) -> NativeBbpBody? {
		guard entity.wraps.count >= 2 else { return nil }
		var shares: [Data] = []
		defer {
			for index in shares.indices { shares[index].resetBytes(in: 0..<shares[index].count) }
		}
		for wrap in entity.wraps {
			guard let share = openWrap(wrap, keys: keys, attempts: &attempts) else { return nil }
			shares.append(share)
		}
		guard var contentKey = NativeCrypto.combineIntersectionShares(shares) else { return nil }
		defer { contentKey.resetBytes(in: 0..<contentKey.count) }
		return decryptBody(entity, contentKey: contentKey)
	}

	private func decryptBody(_ entity: NativeBbpEntity, contentKey: Data) -> NativeBbpBody? {
		guard var plaintext = NativeCrypto.decryptContent(entity.body, contentKey: contentKey) else { return nil }
		defer { plaintext.resetBytes(in: 0..<plaintext.count) }
		guard let body = try? NativeBbpReader.decodeBody(
			plaintext,
			kind: entity.kind,
			wrapCount: entity.wraps.count
		), body.baseHash == state.safeBaseHash else { return nil }
		return body
	}

	private func clearStoredPrivateKeys() {
		for index in privateKeys.indices {
			guard var data = privateKeys[index].data else { continue }
			data.resetBytes(in: 0..<data.count)
			privateKeys[index].data = data
		}
		privateKeys = []
	}

	private static func acceptableRaster(_ image: NSImage) -> Bool {
		let representations = image.representations
		let width = representations.map(\.pixelsWide).max() ?? Int(image.size.width)
		let height = representations.map(\.pixelsHigh).max() ?? Int(image.size.height)
		return width > 0 && height > 0 &&
			width <= NativeBbpReader.maximumRasterDimension &&
			height <= NativeBbpReader.maximumRasterDimension &&
			width <= NativeBbpReader.maximumRasterPixels / height
	}

}

struct ContentView: View {
	@StateObject private var model = PreviewModel()

	var body: some View {
		HSplitView {
			mainPane
			inspector
		}
		.frame(minWidth: 1100, minHeight: 720)
		.background(Color(nsColor: .windowBackgroundColor))
	}

	private var mainPane: some View {
		VStack(alignment: .leading, spacing: 0) {
			HStack(alignment: .top) {
				VStack(alignment: .leading, spacing: 6) {
					Text("BrightBlur Protocol · BBP v1")
						.font(.system(size: 11, weight: .medium, design: .monospaced))
						.foregroundStyle(.secondary)
					Text("Preview")
						.font(.system(size: 30, weight: .semibold))
				}
				Spacer()
				Button("Open image…", action: model.openFile)
					.buttonStyle(.borderedProminent)
			}
			.padding(.bottom, 20)

			if !model.fileName.isEmpty {
				Text(model.fileName)
					.font(.system(size: 13, design: .monospaced))
					.foregroundStyle(.secondary)
					.padding(.bottom, 10)
			}

			NativeImagePreview(image: model.previewImage)
				.frame(maxWidth: .infinity, maxHeight: .infinity)
				.background(Color(nsColor: .controlBackgroundColor))
				.clipShape(RoundedRectangle(cornerRadius: 10))
				.overlay {
					RoundedRectangle(cornerRadius: 10)
						.stroke(Color(nsColor: .separatorColor), lineWidth: 1)
				}

			HStack(spacing: 8) {
				Circle()
					.fill(model.isError ? Color.red : Color.primary)
					.frame(width: 6, height: 6)
				Text(model.statusText)
					.font(.system(size: 13))
					.foregroundStyle(model.isError ? .red : .secondary)
			}
			.padding(.top, 14)
		}
		.padding(24)
		.frame(minWidth: 700)
	}

	private var inspector: some View {
		ScrollView {
			VStack(alignment: .leading, spacing: 18) {
				VStack(alignment: .leading, spacing: 6) {
					Text("Inspector")
						.font(.system(size: 20, weight: .semibold))
					Text("Everything in this pane is native SwiftUI. Private keys remain in this Mac app.")
						.font(.system(size: 13))
						.foregroundStyle(.secondary)
				}

				VStack(alignment: .leading, spacing: 8) {
					Text("Masked image")
						.font(.system(size: 11, weight: .medium, design: .monospaced))
						.foregroundStyle(.secondary)
					NativeImagePreview(image: model.baseImage)
						.frame(height: 170)
						.background(Color(nsColor: .controlBackgroundColor))
						.clipShape(RoundedRectangle(cornerRadius: 8))
						.overlay {
							RoundedRectangle(cornerRadius: 8)
								.stroke(Color(nsColor: .separatorColor), lineWidth: 1)
						}
				}

				GroupBox {
					VStack(alignment: .leading, spacing: 10) {
						ForEach(model.privateKeys) { entry in
							HStack(alignment: .top, spacing: 8) {
								if entry.isDerived {
									Label("Derived private key", systemImage: "key.fill")
									.font(.system(size: 12, weight: .medium))
									Spacer()
									Text("loaded natively")
									.font(.system(size: 11, design: .monospaced))
									.foregroundStyle(.secondary)
								} else {
									TextField("32-byte private key · hex or base64", text: binding(for: entry))
										.textFieldStyle(.roundedBorder)
										.font(.system(size: 12, design: .monospaced))
								}
								Button {
									model.removeKey(entry.id)
								} label: {
									Image(systemName: "minus.circle")
								}
								.buttonStyle(.plain)
								.foregroundStyle(.secondary)
							}
						}
						Button {
							model.addKey()
						} label: {
							Label("Add private key", systemImage: "plus")
						}
						.buttonStyle(.bordered)
						}
					} label: {
						Text("Private keys")
				}

				GroupBox {
					VStack(alignment: .leading, spacing: 10) {
						SecureField("12-word recovery phrase", text: $model.recoveryPhrase)
							.textFieldStyle(.roundedBorder)
						Button("Use in viewer", action: model.useRecoveryPhrase)
							.buttonStyle(.bordered)
							.disabled(model.recoveryPhrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
						Text("The phrase stays in this app. Only the derived private key is retained for this preview.")
							.font(.system(size: 11))
							.foregroundStyle(.secondary)
						if let error = model.recoveryPhraseError {
							Text(error)
								.font(.system(size: 11))
								.foregroundStyle(.red)
						}
					}
				} label: {
					Text("Recovery phrase")
				}

				GroupBox {
					VStack(alignment: .leading, spacing: 12) {
						Text("\(model.state.openedEntities) of \(model.state.entityCount) encrypted entities are open")
							.font(.system(size: 13, weight: .medium))
						if model.state.kind == .empty || model.state.kind == .normal {
							Text(model.state.kind == .normal ? "This is a normal image; there is no BBP metadata." : "Open an image to inspect its BBP metadata.")
								.font(.system(size: 13))
								.foregroundStyle(.secondary)
						} else if model.state.entities.isEmpty {
							Text("No encrypted regions were found.")
								.font(.system(size: 13))
								.foregroundStyle(.secondary)
						} else {
							ForEach(model.state.entities) { entity in
								VStack(alignment: .leading, spacing: 4) {
									HStack {
										Text(entity.kind.capitalized)
											.font(.system(size: 13, weight: .medium))
										Spacer()
										Text("\(entity.wrapCount) key wraps")
											.font(.system(size: 11, design: .monospaced))
											.foregroundStyle(.secondary)
									}
									Text("Add the matching private key to reveal this region")
										.font(.system(size: 11))
										.foregroundStyle(.secondary)
								}
							}
						}
					}
				} label: {
					Text("Accessible metadata")
				}
			}
			.padding(20)
		}
		.frame(width: 380)
	}

	private func binding(for entry: PrivateKeyEntry) -> Binding<String> {
		Binding(
			get: { model.privateKeys.first(where: { $0.id == entry.id })?.value ?? "" },
			set: { value in
				guard let index = model.privateKeys.firstIndex(where: { $0.id == entry.id }) else { return }
				model.privateKeys[index].value = value
				model.refreshKeys()
			}
		)
	}
}

@main
struct BBPPreviewMacOSApp: App {
	init() {
		NSApplication.shared.setActivationPolicy(.regular)
		DispatchQueue.main.async {
			NSApplication.shared.activate(ignoringOtherApps: true)
		}
	}

	var body: some Scene {
		WindowGroup {
			ContentView()
		}
		.windowStyle(.titleBar)
		.windowResizability(.contentSize)
	}
}
