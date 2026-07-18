import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
	clearBbpViewerPrivateKeys,
	privateKeySnapshot,
	setBbpViewerPrivateKeys,
	subscribeToBbpViewerPrivateKeys
} from './keyring';

afterEach(() => clearBbpViewerPrivateKeys());

describe('shared BBP viewer private keys', () => {
	it('updates current listeners and supplies cloned keys to future viewers', () => {
		const listener = vi.fn();
		const unsubscribe = subscribeToBbpViewerPrivateKeys(listener);
		const key = new Uint8Array(32).fill(7);

		setBbpViewerPrivateKeys([key]);
		expect(listener).toHaveBeenCalledOnce();

		key[0] = 9;
		const snapshot = privateKeySnapshot();
		expect(snapshot).toHaveLength(1);
		expect(snapshot[0]).toBeInstanceOf(Uint8Array);
		expect((snapshot[0] as Uint8Array)[0]).toBe(7);

		clearBbpViewerPrivateKeys();
		expect(listener).toHaveBeenCalledTimes(2);
		expect(privateKeySnapshot()).toEqual([]);

		unsubscribe();
		setBbpViewerPrivateKeys([key]);
		expect(listener).toHaveBeenCalledTimes(2);
	});
});
