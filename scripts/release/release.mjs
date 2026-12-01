// @ts-check
// Release logic for Corral. Pure functions, no dependencies.
// Versions are plain major.minor.patch: odd minor = pre-release, even minor = stable.

export const PLACEHOLDER_PUBLISHER = 'your-publisher-id';

/**
 * @param {string} version
 * @returns {'pre-release' | 'stable'}
 */
export function channelFor(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) {
    throw new Error(`Invalid version "${version}": expected major.minor.patch`);
  }
  return Number(m[2]) % 2 === 1 ? 'pre-release' : 'stable';
}

/**
 * @param {string} tag
 * @param {string} pkgVersion
 * @returns {void}
 */
export function assertTagMatches(tag, pkgVersion) {
  if (`v${pkgVersion}` !== tag) {
    throw new Error(`Tag "${tag}" does not match package.json version "${pkgVersion}" (expected "v${pkgVersion}")`);
  }
}

/**
 * @param {{ publisher: string, version: string }} pkg
 * @param {boolean} releaseIsPrerelease
 * @returns {void}
 */
export function assertPublishable(pkg, releaseIsPrerelease) {
  if (pkg.publisher === PLACEHOLDER_PUBLISHER) {
    throw new Error(
      `Refusing to publish: package.json publisher is still the placeholder "${PLACEHOLDER_PUBLISHER}". See docs/releasing.md.`,
    );
  }
  const channel = channelFor(pkg.version);
  const expected = channel === 'pre-release';
  if (expected !== releaseIsPrerelease) {
    throw new Error(
      `Channel mismatch: version ${pkg.version} is ${channel}, but the GitHub release is marked ${
        releaseIsPrerelease ? 'pre-release' : 'stable'
      }.`,
    );
  }
}

/**
 * The rolling "nightly" release is never published to a store.
 * @param {string} tag
 * @returns {boolean}
 */
export function shouldPublish(tag) {
  return /^v\d+\.\d+\.\d+$/.test(tag);
}

/**
 * @param {string} markdown
 * @param {string} version
 * @returns {string}
 */
export function changelogSection(markdown, version) {
  const lines = markdown.split('\n');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heading = new RegExp(`^## ${escaped}(\\s.*)?$`);
  const start = lines.findIndex((l) => heading.test(l));
  if (start === -1) {
    throw new Error(`CHANGELOG.md has no section for version ${version}`);
  }
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join('\n');
}

/**
 * @param {string} version
 * @param {Date} date
 * @param {string} sha
 * @returns {string}
 */
export function nightlyName(version, date, sha) {
  const ymd = date.toISOString().slice(0, 10).replace(/-/g, '');
  return `corral-${version}-nightly.${ymd}.${sha.slice(0, 7)}.vsix`;
}
