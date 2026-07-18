export type BbpDecodeErrorCode =
	| 'TRUNCATED'
	| 'MALFORMED'
	| 'NON_CANONICAL'
	| 'DUPLICATE_KEY'
	| 'UNSAFE_INTEGER'
	| 'LENGTH_LIMIT'
	| 'TYPE_MISMATCH';

export class BbpDecodeError extends Error {
	constructor(
		message: string,
		readonly code: BbpDecodeErrorCode,
		options?: ErrorOptions
	) {
		super(message, options);
		this.name = 'BbpDecodeError';
	}
}

export class CborDecodeError extends BbpDecodeError {
	constructor(message: string, code: BbpDecodeErrorCode, options?: ErrorOptions) {
		super(`CBOR: ${message}`, code, options);
		this.name = 'CborDecodeError';
	}
}

export class BbpContainerDecodeError extends BbpDecodeError {
	constructor(message: string, code: BbpDecodeErrorCode, options?: ErrorOptions) {
		super(`BBP container: ${message}`, code, options);
		this.name = 'BbpContainerDecodeError';
	}
}

export class BbpStructureError extends BbpDecodeError {
	constructor(message: string, options?: ErrorOptions) {
		super(`BBP: ${message}`, 'TYPE_MISMATCH', options);
		this.name = 'BbpStructureError';
	}
}
