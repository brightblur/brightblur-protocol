#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
	printf 'Usage: %s <package-directory>\n' "$0" >&2
	exit 64
fi

package_directory=$1

publish_package() {
	manifest=$1
	name=$(node -p "require('./$manifest').name")
	version=$(node -p "require('./$manifest').version")
	archive_name=$(printf '%s-%s.tgz' "$name" "$version" | tr -d '@' | tr '/' '-')
	archive="$package_directory/$archive_name"

	if [ ! -f "$archive" ]; then
		printf 'Missing package archive: %s\n' "$archive" >&2
		exit 66
	fi

	if npm view "$name@$version" version --json >/dev/null 2>&1; then
		printf '%s@%s is already published; skipping.\n' "$name" "$version"
		return
	fi

	npm publish "$archive" --access public --tag next
}

publish_package packages/crypto/package.json
publish_package packages/bbp/package.json
publish_package packages/bbp-compositor/package.json
publish_package packages/bbp-viewer/package.json
