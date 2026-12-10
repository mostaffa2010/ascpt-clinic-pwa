// =========================================================================
// Loads a browser ES module in Node for behaviour tests.
//
// The app modules import Firebase from CDN URLs and other browser modules, so
// they cannot be imported directly. This loader strips the import statements
// and runs the module body with the caller's stubs bound to the names the
// module imported. The class/function under test is then the REAL
// implementation, not a copy of it.
// =========================================================================

import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {string} rootDir repository root
 * @param {string} relPath module path relative to the root, e.g. 'js/db.js'
 * @param {{globals?: Object, exportNames?: string[]}} options
 *   globals: values bound to the module's imported names
 *   exportNames: names to return from the module
 */
export function loadModule(rootDir, relPath, { globals = {}, exportNames = [] } = {}) {
  const source = fs.readFileSync(path.join(rootDir, relPath), 'utf-8');
  return evalModuleSource(source, globals, exportNames);
}

export function evalModuleSource(source, globals = {}, exportNames = []) {
  const stripped = source
    // import ... from '...';  (multi-line named imports included)
    .replace(/^[ \t]*import\s+[\s\S]*?from\s*['"][^'"]+['"];?[ \t]*$/gm, '')
    // export class X / export const X / export function X
    .replace(/^[ \t]*export\s+(?=(?:class|const|let|var|function|async)\s)/gm, '');
  const names = Object.keys(globals);
  const body = `${stripped}\nreturn { ${exportNames.join(', ')} };`;
  // eslint-disable-next-line no-new-func
  const factory = new Function(...names, body);
  return factory(...names.map((name) => globals[name]));
}
