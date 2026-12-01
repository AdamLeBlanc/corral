#!/usr/bin/env node
// @ts-check
// Thin CLI over release.mjs for GitHub Actions workflows.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  channelFor,
  assertTagMatches,
  assertPublishable,
  shouldPublish,
  changelogSection,
  nightlyName,
} from './release.mjs';

const root = new URL('../../', import.meta.url);

/** @param {string} file */
const read = (file) => readFileSync(fileURLToPath(new URL(file, root)), 'utf8');
const pkg = () => JSON.parse(read('package.json'));

/**
 * @param {string | undefined} value
 * @param {string} name
 * @returns {string}
 */
function need(value, name) {
  if (!value) throw new Error(`Missing argument: <${name}>`);
  return value;
}

const [cmd, arg] = process.argv.slice(2);

try {
  switch (cmd) {
    case 'channel':
      console.log(channelFor(need(arg, 'version')));
      break;
    case 'check-tag':
      assertTagMatches(need(arg, 'tag'), pkg().version);
      break;
    case 'check-publish': {
      const v = need(arg, 'isPrerelease');
      if (v !== 'true' && v !== 'false') throw new Error('<isPrerelease> must be "true" or "false"');
      assertPublishable(pkg(), v === 'true');
      break;
    }
    case 'should-publish':
      process.exitCode = shouldPublish(need(arg, 'tag')) ? 0 : 1;
      break;
    case 'notes':
      console.log(changelogSection(read('CHANGELOG.md'), need(arg, 'version')).trim());
      break;
    case 'nightly-name':
      console.log(nightlyName(pkg().version, new Date(), need(arg, 'sha')));
      break;
    default:
      throw new Error(
        'Usage: cli.mjs <channel <version> | check-tag <tag> | check-publish <true|false> | should-publish <tag> | notes <version> | nightly-name <sha>>',
      );
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(2);
}
