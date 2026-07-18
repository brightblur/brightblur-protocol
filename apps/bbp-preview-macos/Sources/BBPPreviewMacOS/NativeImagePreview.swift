import AppKit
import SwiftUI

struct NativeImagePreview: NSViewRepresentable {
	let image: NSImage?

	func makeNSView(context: Context) -> NSImageView {
		let imageView = NSImageView()
		imageView.imageScaling = .scaleProportionallyUpOrDown
		imageView.imageAlignment = .alignCenter
		imageView.imageFrameStyle = .none
		imageView.isEditable = false
		imageView.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
		imageView.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
		return imageView
	}

	func updateNSView(_ imageView: NSImageView, context: Context) {
		imageView.image = image
	}
}
