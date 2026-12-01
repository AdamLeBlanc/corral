import { describe, it, expect } from 'vitest';
import {
  channelFor,
  assertTagMatches,
  assertPublishable,
  shouldPublish,
  changelogSection,
  nightlyName,
} from '../../../scripts/release/release.mjs';

describe('channelFor', () => {
  it('maps odd minor to pre-release and even minor to stable', () => {
    expect(channelFor('0.1.0')).toBe('pre-release');
    expect(channelFor('0.2.3')).toBe('stable');
    expect(channelFor('1.11.0')).toBe('pre-release');
  });
  it('rejects non x.y.z versions', () => {
    expect(() => channelFor('0.1.0-rc.1')).toThrow();
  });
});

describe('assertTagMatches', () => {
  it('passes when the tag is v + version', () => {
    expect(() => assertTagMatches('v0.1.0', '0.1.0')).not.toThrow();
  });
  it('throws on mismatch', () => {
    expect(() => assertTagMatches('v0.1.1', '0.1.0')).toThrow();
  });
});

describe('assertPublishable', () => {
  it('refuses the placeholder publisher and points to docs/releasing.md', () => {
    expect(() => assertPublishable({ publisher: 'your-publisher-id', version: '0.2.0' }, false)).toThrow(
      /docs\/releasing\.md/,
    );
  });
  it('refuses a channel mismatch', () => {
    expect(() => assertPublishable({ publisher: 'adam', version: '0.1.0' }, false)).toThrow();
  });
  it('passes when everything agrees', () => {
    expect(() => assertPublishable({ publisher: 'adam', version: '0.1.0' }, true)).not.toThrow();
  });
});

describe('shouldPublish', () => {
  it('never publishes nightly, publishes version tags only', () => {
    expect(shouldPublish('nightly')).toBe(false);
    expect(shouldPublish('v0.2.0')).toBe(true);
    expect(shouldPublish('foo')).toBe(false);
  });
});

describe('changelogSection', () => {
  const md = '# C\n\n## 0.1.0 (unreleased)\n\n- a\n\n## 0.0.1\n\n- b\n';
  it('returns the body under the version heading', () => {
    expect(changelogSection(md, '0.1.0').trim()).toBe('- a');
    expect(changelogSection(md, '0.0.1').trim()).toBe('- b');
  });
  it('throws when the version is missing', () => {
    expect(() => changelogSection(md, '9.9.9')).toThrow();
  });
});

describe('nightlyName', () => {
  it('builds the vsix file name', () => {
    expect(nightlyName('0.1.0', new Date('2026-12-01T03:00:00Z'), 'abcdef1234')).toBe(
      'corral-0.1.0-nightly.20261201.abcdef1.vsix',
    );
  });
});
