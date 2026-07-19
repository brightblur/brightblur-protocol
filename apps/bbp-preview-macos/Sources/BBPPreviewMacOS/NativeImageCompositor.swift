import AppKit

enum NativeImageCompositor {
	static func compose(base: NSImage?, bodies: [NativeBbpBody]) -> NSImage? {
		guard let base else { return nil }
		let size = base.size
		guard size.width > 0, size.height > 0 else { return base }

		let output = NSImage(size: size)
		output.lockFocusFlipped(false)
		defer { output.unlockFocus() }
		base.draw(in: NSRect(origin: .zero, size: size), from: .zero, operation: .copy, fraction: 1)

		for body in bodies {
			guard let crop = NSImage(data: body.pixels), acceptableRaster(crop) else { continue }
			let rect = NSRect(
				x: body.x * size.width,
				y: (1 - body.y - body.height) * size.height,
				width: body.width * size.width,
				height: body.height * size.height
			)
			crop.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1)
		}
		return output
	}

	static func acceptableRaster(_ image: NSImage) -> Bool {
		let representations = image.representations
		let width = representations.map(\.pixelsWide).max() ?? Int(image.size.width)
		let height = representations.map(\.pixelsHigh).max() ?? Int(image.size.height)
		return width > 0 && height > 0 &&
			width <= NativeBbpReader.maximumRasterDimension &&
			height <= NativeBbpReader.maximumRasterDimension &&
			width <= NativeBbpReader.maximumRasterPixels / height
	}
}
