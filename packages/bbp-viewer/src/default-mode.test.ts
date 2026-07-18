import { describe, expect, it } from 'vite-plus/test';
import { defaultViewerPanelRule } from './view-mode';

describe('BBP viewer default mode', () => {
	it('shows the revealed image unless another mode is requested', () => {
		expect(defaultViewerPanelRule).toBe(
			':host(:not([compare]):not([mask-only])) .panel:last-of-type { display: none; }'
		);
	});
});
