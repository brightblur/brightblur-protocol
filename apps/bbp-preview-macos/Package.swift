// swift-tools-version: 6.0
import PackageDescription
import Foundation

let packageRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let rustLibraryPath = packageRoot
	.deletingLastPathComponent()
	.deletingLastPathComponent()
	.appendingPathComponent("rust/target/debug")
	.path

let package = Package(
	name: "BBPPreviewMacOS",
	platforms: [.macOS(.v14)],
	products: [
		.executable(name: "BBPPreviewMacOS", targets: ["BBPPreviewMacOS"])
	],
	targets: [
		.target(
			name: "BBPCryptoFFI",
			path: "Sources/BBPCryptoFFI",
			publicHeadersPath: "include"
		),
		.executableTarget(
			name: "BBPPreviewMacOS",
			dependencies: ["BBPCryptoFFI"],
			path: "Sources/BBPPreviewMacOS",
			exclude: ["Resources"],
			linkerSettings: [
				.unsafeFlags(["-Xlinker", "-force_load", "-Xlinker", "\(rustLibraryPath)/libbbp_crypto.a"])
			]
		),
		.testTarget(
			name: "BBPPreviewMacOSTests",
			dependencies: ["BBPPreviewMacOS"],
			path: "Tests/BBPPreviewMacOSTests",
			resources: [.copy("Fixtures")]
		)
	]
)
