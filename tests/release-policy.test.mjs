import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestStableRelease, validateReleaseManifest } from '../scripts/release-policy.mjs';

const manifest = { schema: 1, tag: 'v0.2.0', version: '0.2.0', revision: 'a'.repeat(40), archive: 'OptionFinder-windows-x64.zip', sha256: 'b'.repeat(64) };
test('stable metadata rejects prerelease tags, wrong versions and invalid hashes', () => {
  assert.equal(validateReleaseManifest(manifest, manifest.tag), manifest);
  for (const patch of [{ tag: 'main' }, { version: '0.3.0' }, { revision: 'main' }, { sha256: 'bad' }, { archive: '../file.zip' }]) {
    assert.throws(() => validateReleaseManifest({ ...manifest, ...patch }, manifest.tag));
  }
});
test('release lookup only requests fixed repository URLs and fails closed on unpublished metadata', async () => {
  const urls = [];
  const request = async url => { urls.push(url); return Response.json({ ...manifest, browser_download_url: 'https://attacker.invalid' }); };
  assert.equal((await latestStableRelease(request)).revision, manifest.revision);
  assert.deepEqual(urls, ['https://github.com/bergrima/tse-option-finder/releases/latest/download/release.json']);
  await assert.rejects(latestStableRelease(async () => Response.json({ tag_name: 'v0.2.0', prerelease: true })), /پایدار/);
});
