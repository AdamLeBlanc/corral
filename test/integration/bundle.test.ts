import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

// Loads the built bundle in a plain Node CJS process (as the VS Code
// extension host does), with a stub `vscode` module, and checks that the
// module evaluates and exports activate/deactivate.
const loader = `
const Module = require('module');
const orig = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'vscode') return new Proxy({}, { get: () => new Proxy(function () {}, { get: () => ({}) }) });
  return orig.call(this, req, ...rest);
};
const ext = require(process.argv[1]);
process.stdout.write(typeof ext.activate + ',' + typeof ext.deactivate);
`;

describe('bundle', () => {
  it('evaluates in a CommonJS host without throwing', () => {
    execFileSync('node', ['esbuild.mjs'], { cwd: root });
    const out = execFileSync('node', ['-e', loader, resolve(root, 'dist/extension.js')], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(out).toBe('function,function');
  });
});
