export async function resolve(specifier, context, nextResolve) {
	const candidates = [specifier];
	if (specifier.endsWith('.js')) candidates.push(`${specifier.slice(0, -3)}.ts`);
	const basename = specifier.split('/').at(-1) ?? '';
	if (!specifier.startsWith('node:') && !basename.includes('.')) candidates.push(`${specifier}.ts`);
	for (const candidate of candidates.slice(1)) {
		try {
			return await nextResolve(candidate, context, nextResolve);
		} catch {
			// Try the next candidate.
		}
	}
	return nextResolve(specifier, context, nextResolve);
}
