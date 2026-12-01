export const PLACEHOLDER_PUBLISHER: string;
export function channelFor(version: string): 'pre-release' | 'stable';
export function assertTagMatches(tag: string, pkgVersion: string): void;
export function assertPublishable(pkg: { publisher: string; version: string }, releaseIsPrerelease: boolean): void;
export function shouldPublish(tag: string): boolean;
export function changelogSection(markdown: string, version: string): string;
export function nightlyName(version: string, date: Date, sha: string): string;
