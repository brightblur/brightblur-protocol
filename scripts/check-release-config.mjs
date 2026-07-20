import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const repositoryUrl = 'https://github.com/brightblur/brightblur-protocol.git';
const packageNames = ['bbp', 'bbp-compositor', 'crypto', 'bbp-viewer'];

function readJson(path) {
	return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

function assertImportExport(packageJson, packagePath) {
	for (const [name, value] of Object.entries(packageJson.exports ?? {})) {
		const importPath = typeof value === 'string' ? value : value.import;
		assert.equal(
			importPath?.startsWith('./dist/'),
			true,
			`${packagePath} export ${name} must point to compiled dist output`
		);
	}
}

for (const packageName of packageNames) {
	const packagePath = `packages/${packageName}`;
	const packageJson = readJson(`${packagePath}/package.json`);

	assert.equal(packageJson.private, false, `${packagePath} must be publishable`);
	assert.match(packageJson.version, /^0\.1\.0-alpha\.1$/, `${packagePath} must use the alpha release version`);
	assert.equal(packageJson.repository.url, repositoryUrl, `${packagePath} must identify the public repository`);
	assert.deepEqual(packageJson.publishConfig, { access: 'public' }, `${packagePath} must be public by default`);
	assert.ok(packageJson.files.includes('dist'), `${packagePath} must publish dist output`);
	assert.ok(packageJson.scripts.build, `${packagePath} must have a build script`);
	assertImportExport(packageJson, packagePath);

	for (const dependencies of [packageJson.devDependencies ?? {}]) {
		for (const [dependency, version] of Object.entries(dependencies)) {
			assert.equal(
				version.startsWith('workspace:'),
				false,
				`${packagePath} dependency ${dependency} must be installable outside the workspace`
			);
		}
	}
}

const cryptoPackage = readJson('packages/crypto/package.json');
assert.ok(cryptoPackage.files.includes('wasm'), 'crypto must publish the generated WASM directory');
assert.ok(existsSync(resolve(root, 'packages/crypto/.npmignore')), 'crypto must override wasm-pack ignore rules for npm');
assert.ok(existsSync(resolve(root, 'packages/crypto/wasm/.npmignore')), 'crypto must preserve generated WASM files in npm');
assert.ok(existsSync(resolve(root, 'packages/crypto/wasm/bbp_crypto_bg.wasm')), 'crypto WASM output is missing');

const packDestination = mkdtempSync(resolve(tmpdir(), 'bbp-release-'));
try {
	for (const packageName of packageNames) {
		const packagePath = resolve(root, 'packages', packageName);
		execFileSync('pnpm', ['pack', '--pack-destination', packDestination], {
			cwd: packagePath,
			stdio: 'pipe'
		});
		const tarballName = readdirSync(packDestination).find((name) => name.includes(`brightblur-${packageName}-`));
		assert.ok(tarballName, `No tarball was produced for ${packageName}`);
		const tarballPath = resolve(packDestination, tarballName);
		const packedFiles = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' });
		assert.match(packedFiles, /package\/dist\/index\.(mjs|js)/, `${packageName} dist entry is missing`);
		if (packageName === 'crypto') assert.match(packedFiles, /package\/wasm\/bbp_crypto_bg\.wasm/);

		const packedJson = JSON.parse(execFileSync('tar', ['-xOf', tarballPath, 'package/package.json'], { encoding: 'utf8' }));
		for (const version of Object.values(packedJson.dependencies ?? {})) {
			assert.equal(version.startsWith('workspace:'), false, `${packageName} tarball retains a workspace dependency`);
		}
	}
} finally {
	rmSync(packDestination, { recursive: true, force: true });
}

const rootPackage = readJson('package.json');
assert.ok(rootPackage.scripts['build:packages'], 'root package must build public packages');
assert.ok(rootPackage.scripts['build:site'], 'root package must expose a Pages build');
assert.equal(
	rootPackage.scripts['build:pages'],
	'sh scripts/build-pages.sh',
	'root package must expose the Cloudflare Pages build entrypoint'
);
assert.ok(existsSync(resolve(root, 'scripts/build-pages.sh')), 'Cloudflare Pages build script is missing');
assert.equal(
	rootPackage.scripts['deploy:pages'],
	'wrangler pages deploy apps/bbp-preview/dist --project-name brightblur-protocol',
	'root package must expose an explicit Cloudflare Pages deploy entrypoint'
);
assert.match(rootPackage.devDependencies?.wrangler ?? '', /^4\./, 'Wrangler v4 must be pinned in the workspace');
assert.ok(rootPackage.scripts['test:release'], 'root package must expose the release smoke test');
assert.match(
	rootPackage.devDependencies?.['@changesets/cli'] ?? '',
	/^\^?2\./,
	'Changesets CLI v2 must be pinned in the workspace'
);
assert.equal(rootPackage.scripts.changeset, 'changeset', 'root package must expose the Changesets CLI');
assert.equal(
	rootPackage.scripts['version-packages'],
	'changeset version',
	'root package must expose package versioning through Changesets'
);

const changesetsConfig = readJson('.changeset/config.json');
assert.equal(changesetsConfig.access, 'public', 'Changesets must publish public packages');
assert.equal(changesetsConfig.baseBranch, 'main', 'Changesets must compare changes against main');
assert.equal(
	changesetsConfig.updateInternalDependencies,
	'patch',
	'Changesets must update internal package dependencies for patch releases'
);
assert.deepEqual(
	changesetsConfig.privatePackages,
	{ version: false, tag: false },
	'Changesets must leave private applications outside package releases'
);

const prereleaseConfig = readJson('.changeset/pre.json');
assert.equal(prereleaseConfig.mode, 'pre', 'Changesets must remain in prerelease mode before BBP v1');
assert.equal(prereleaseConfig.tag, 'alpha', 'Changesets prereleases must use the alpha tag');

const pagesConfig = readFileSync(resolve(root, 'wrangler.jsonc'), 'utf8');
assert.match(pagesConfig, /"name": "brightblur-protocol"/);
assert.match(pagesConfig, /"pages_build_output_dir": "\.\/apps\/bbp-preview\/dist"/);

const deployment = readFileSync(resolve(root, 'docs/deployment.md'), 'utf8');
assert.match(deployment, /protocol\.brightblur\.app/);

const rootReadme = readFileSync(resolve(root, 'README.md'), 'utf8');
assert.match(rootReadme, /npm install @brightblur\/bbp-viewer@next/);
for (const packageName of packageNames) {
	const packageReadme = readFileSync(resolve(root, `packages/${packageName}/README.md`), 'utf8');
	assert.match(
		packageReadme,
		new RegExp(`npm install @brightblur/${packageName}@next`),
		`${packageName} README must install the current prerelease from the next tag`
	);
}

const format = readFileSync(resolve(root, 'docs/format.md'), 'utf8');
assert.match(format, /## Normative language/);
assert.match(format, /### 4\.1 Top-level payload/);
assert.match(format, /### 6\.2 Content encryption/);
assert.match(format, /### 6\.3 Wrap envelope/);
assert.match(format, /## 11\. Decoder behaviour and errors/);
assert.match(format, /## 12\. Conformance requirements/);
assert.match(format, /protocol does not prescribe pixelation, mosaicing, blurring, removal/);
assert.doesNotMatch(format, /Exact KDF and transcript binding.*open/i);

const implementation = readFileSync(resolve(root, 'docs/implementation.md'), 'utf8');
assert.match(implementation, /fully native macOS viewer/i);
assert.doesNotMatch(implementation, /WebKit|WKWebView/);

const publishWorkflow = readFileSync(resolve(root, '.github/workflows/publish.yml'), 'utf8');
assert.match(publishWorkflow, /id-token: write/);
assert.match(publishWorkflow, /tags:/);
assert.match(publishWorkflow, /scripts\/publish-packages\.sh/);
assert.match(publishWorkflow, /actions\/checkout@v7/);
assert.match(publishWorkflow, /actions\/setup-node@v7/);
assert.match(publishWorkflow, /pnpm\/action-setup@v6/);
assert.doesNotMatch(publishWorkflow, /package-manager-cache/);

const publishScript = readFileSync(resolve(root, 'scripts/publish-packages.sh'), 'utf8');
assert.match(publishScript, /npm view/);
assert.match(publishScript, /npm publish/);
assert.match(publishScript, /--tag next/);

const siteHome = readFileSync(resolve(root, 'apps/bbp-preview/index.html'), 'utf8');
const siteDemo = readFileSync(resolve(root, 'apps/bbp-preview/demo/index.html'), 'utf8');
const siteSpec = readFileSync(resolve(root, 'apps/bbp-preview/spec/index.html'), 'utf8');
const siteWebComponent = readFileSync(resolve(root, 'apps/bbp-preview/web-component/index.html'), 'utf8');
const siteStyles = readFileSync(resolve(root, 'apps/bbp-preview/src/site.css'), 'utf8');
const site = [siteHome, siteDemo, siteSpec, siteWebComponent, siteStyles].join('\n');
const siteScript = readFileSync(resolve(root, 'apps/bbp-preview/src/main.ts'), 'utf8');
const viewerSource = readFileSync(resolve(root, 'packages/bbp-viewer/src/index.ts'), 'utf8');
assert.match(
	siteDemo,
	/<bbp-viewer id="bbpViewer" compare style="--bbp-reveal-position: 31%"/,
	'the seeded comparison must start between the two faces'
);
assert.match(
	viewerSource,
	/getComputedStyle\(this\)\.getPropertyValue\('--bbp-reveal-position'\)/,
	'the comparison range must adopt a host-configured starting position'
);
const imageSourceIndex = siteDemo.indexOf('<div class="compact-file">');
const safeBaseControlsIndex = siteDemo.indexOf('<section class="safe-base-controls');
const loadedKeysIndex = siteDemo.indexOf('<details class="advanced-details" open>');
assert.ok(
	imageSourceIndex < safeBaseControlsIndex && safeBaseControlsIndex < loadedKeysIndex,
	'safe-base controls must appear directly after the image source and before secondary controls'
);
assert.match(siteDemo, /<section class="safe-base-controls[^>]*aria-labelledby="safe-base-title"/);
assert.doesNotMatch(siteDemo, /<details[^>]*>[\s\S]{0,200}<summary>Safe-base appearance<\/summary>/);
assert.match(siteHome, /https:\/\/protocol\.brightblur\.app\//);
assert.match(siteHome, /href="\/demo\/"/);
assert.match(siteHome, /href="\/spec\/"/);
assert.match(siteHome, /href="\/web-component\/"/);
assert.match(siteHome, /npm install @brightblur\/bbp-viewer@next/);
assert.match(siteWebComponent, /npm install @brightblur\/bbp-viewer@next/);
assert.match(siteWebComponent, /apps\/bbp-preview-macos/);
assert.match(siteSpec, /docs\/format\.md/);
assert.match(siteSpec, /Decoder behaviour/);
assert.match(siteSpec, /xwing-draft08/);
assert.match(siteSpec, /BBP requires a safe base but does not prescribe how an app creates one/);
assert.match(siteHome, /hero-intersection/);
assert.doesNotMatch(site, /letter-spacing/, 'the site must use native typeface spacing');
assert.doesNotMatch(viewerSource, /letter-spacing/, 'the viewer must use native typeface spacing');
assert.match(siteStyles, /font-optical-sizing:\s*auto/, 'the site must enable the opsz font axis');
assert.match(siteDemo, /font-optical-sizing:\s*auto/, 'the demo must enable the opsz font axis');
assert.match(viewerSource, /font-optical-sizing:\s*auto/, 'the viewer must enable the opsz font axis');
assert.match(
	siteDemo,
	/<select id="downloadFormat"><option value="jpeg" selected>JPEG<\/option><option value="webp">WebP<\/option><option value="png">PNG<\/option><\/select>/,
	'JPEG must be the default export format, followed by WebP and PNG'
);
assert.match(
	siteScript,
	/cropSquare\(square,[\s\S]{0,200}format\)/,
	'region crops must use the selected export format'
);
assert.match(
	siteScript,
	/function drawEditor\(\)[\s\S]{0,700}drawRedactedRegion\(/,
	'the drawing surface must immediately show the destructive safe base'
);
assert.match(
	siteScript,
	/redactionStyle\.addEventListener\('change',[\s\S]{0,120}drawEditor\(\)[\s\S]{0,120}schedulePreviewEncode\(\)/,
	'changing the region treatment must redraw both the source surface and BBP preview'
);
assert.match(
	siteScript,
	/Math\.max\(16, Math\.min\(target\.width, target\.height\) \* 0\.18\)/,
	'the Gaussian safe-base treatment must strongly obscure protected regions'
);
assert.match(
	siteScript,
	/const blurPadding = blurRadius \* 3;[\s\S]{0,900}expandedSource[\s\S]{0,900}expandedTarget/,
	'the Gaussian treatment must sample beyond region edges so sharp pixels cannot bleed through'
);
assert.doesNotMatch(siteScript, /fillText\('🙂'/, 'the smiley treatment must not depend on emoji font metrics');
assert.doesNotMatch(siteScript, /fillStyle\s*=\s*'#f4f4f4'/, 'the smiley treatment must not paint an opaque tile');
assert.match(
	siteScript,
	/const diameter = Math\.min\(target\.width, target\.height\) \* 0\.88/,
	'the smiley must remain inset within the region’s smaller dimension'
);
assert.match(
	siteScript,
	/style === 'emoji'[\s\S]{0,200}drawSmiley\(/,
	'the smiley treatment must draw the transparent overlay'
);
assert.doesNotMatch(
	siteScript,
	/style === 'emoji'[\s\S]{0,200}drawMosaicRegion\(/,
	'the smiley treatment must leave the underlying source pixels visible'
);
assert.match(
	siteDemo,
	/<div class="image-surface">\s*<div class="toolbar">[\s\S]{0,400}<div class="image-stage">[\s\S]{0,1200}<div id="createPanel"/,
	'draw and preview modes must share the same image header geometry'
);
assert.doesNotMatch(siteDemo, /workspace-tabs|role="tablist"/, 'image mode must not use a full-width tab switcher');
assert.match(
	siteDemo,
	/<div class="image-stage">\s*<button id="drawModeButton"[^>]*aria-label="Draw regions"[^>]*>[\s\S]{0,500}<div id="createPanel"/,
	'drawing mode must use a compact affordance over the image'
);
assert.match(
	siteDemo,
	/\.image-mode-toggle\s*\{[^}]*width:\s*36px;[^}]*height:\s*36px;[^}]*border-radius:\s*999px/,
	'the drawing affordance must remain a fixed-size image tool'
);
assert.match(siteDemo, /<p class="editor-status">Drag across the image to add a protected region\.<\/p>/);
assert.match(viewerSource, /\.status\s*\{[^}]*box-sizing:\s*border-box;[^}]*height:\s*40px;/);
assert.match(
	siteScript,
	/drawModeButton\.addEventListener\('click', \(\) =>[\s\S]{0,120}activateWorkspace\(workspace\.dataset\.active === 'create' \? 'viewer' : 'create'\)/,
	'the image affordance must toggle drawing mode'
);
assert.match(
	siteDemo,
	/\.image-surface \.editor-shell\s*\{[^}]*padding:\s*12px;[^}]*border:\s*1px solid transparent/,
	'the drawing canvas must use the same inset as the viewer component'
);
assert.match(
	siteDemo,
	/\.editor-canvas-wrap\s*\{[^}]*border:\s*1px solid transparent/,
	'the drawing image must align with the bordered viewer stage'
);
assert.match(
	siteScript,
	/const scale = Math\.min\(144 \/ rect\.width, 112 \/ rect\.height\)/,
	'region thumbnails must fit their source crop without changing its aspect ratio'
);
assert.match(
	siteDemo,
	/\.region-thumb\s*\{[^}]*width:\s*auto;[^}]*height:\s*auto;[^}]*max-width:\s*72px;[^}]*max-height:\s*56px/,
	'region thumbnail CSS must preserve the fitted canvas aspect ratio'
);
assert.match(
	siteDemo,
	/\.square-row\.region-media\s*\{[^}]*grid-template-columns:\s*fit-content\(72px\) minmax\(0, 1fr\) auto/,
	'region rows must size the thumbnail column to its visible crop'
);
assert.match(
	siteDemo,
	/For example, the smiley overlay intentionally leaves source pixels visible\./,
	'the safe-base example must read as an example rather than a general rule'
);
assert.match(
	siteScript,
	/summary\.textContent = `\+\$\{intersections\.length\} intersection\$\{intersections\.length === 1 \? '' : 's'\}`/,
	'generated intersections must collapse into a compact count'
);
assert.doesNotMatch(siteScript, /intersection-row/, 'generated intersections must not render as full region cards');
assert.match(
	siteDemo,
	/\.intersection-summary\s*\{[^}]*color:\s*var\(--ink3\)/,
	'the generated intersection count must have low visual hierarchy'
);
assert.match(
	siteDemo,
	/\.publish-controls\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(110px, 140px\) max-content/,
	'the download controls must retain stable columns'
);
assert.match(
	siteDemo,
	/<div class="publish-controls">[\s\S]{0,600}<\/div><p class="hint">HEIF/,
	'the HEIF note must sit outside the control grid'
);
assert.match(siteDemo, /#encryptButton\s*\{[^}]*white-space:\s*nowrap/, 'the download button must not wrap');
assert.match(siteScript, /canvasToImageBytes\(cropCanvas, format\)/, 'crop encoding must not be hard-coded to WebP');
assert.doesNotMatch(site, /main\s*\{[^}]*overflow:\s*hidden/, 'the site must not hide page-level overflow');
assert.match(siteDemo, /\.doc-grid\s*>\s*\*\s*\{[^}]*min-width:\s*0/, 'demo grid items must shrink');
assert.match(siteStyles, /pre\s*\{[^}]*max-width:\s*100%/, 'documentation code blocks must remain inside their cards');
assert.ok(existsSync(resolve(root, 'apps/bbp-preview/public/robots.txt')), 'site robots.txt is missing');

console.log('Release configuration is valid.');
