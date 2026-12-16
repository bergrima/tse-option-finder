export const RELEASE_REPOSITORY = 'bergrima/tse-option-finder';
export const stableTag = value => /^v\d+\.\d+\.\d+$/.test(value);

export function validateReleaseManifest(value, tag) {
  if (!stableTag(tag) || value?.schema !== 1 || value.tag !== tag ||
      value.version !== tag.slice(1) || !/^[a-f0-9]{40}$/.test(value.revision) ||
      value.archive !== 'OptionFinder-windows-x64.zip' || !/^[a-f0-9]{64}$/.test(value.sha256)) {
    throw new Error('اطلاعات نسخهٔ پایدار معتبر نیست؛ آپدیت متوقف شد.');
  }
  return value;
}

export async function latestStableRelease(request = fetch) {
  // GitHub's official latest-asset URL avoids the unauthenticated REST API
  // quota shared by users behind the same NAT or VPN. No token is shipped.
  const response = await request(`https://github.com/${RELEASE_REPOSITORY}/releases/latest/download/release.json`, {
    headers: { Accept: 'application/json', 'User-Agent': 'OptionFinder-Updater' }, signal: AbortSignal.timeout(15000), cache: 'no-store',
  });
  if (!response.ok) throw new Error('نسخهٔ پایدار قابل دریافت نیست؛ اتصال به GitHub و وجود Release رسمی را بررسی کن.');
  const value = await response.json();
  return validateReleaseManifest(value, value?.tag);
}
