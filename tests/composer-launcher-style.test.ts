import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('floating composer launcher uses a transparent background and no drop shadow at rest',()=>{
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  const baseRule=css.match(/(?:^|\n)\.t3-composer-launcher\s*\{([^}]*)\}/);
  assert.ok(baseRule,'Expected a base .t3-composer-launcher rule in styles.css');
  const declarations=baseRule[1];
  assert.match(declarations,/\bbackground\s*:\s*transparent\b/);
  assert.doesNotMatch(declarations,/--background-primary\b/);
  assert.match(declarations,/\bbox-shadow\s*:\s*none\b/);
  assert.doesNotMatch(declarations,/--shadow-/);
  assert.match(css,/@media\s*\(hover:\s*hover\)\s*\{\s*\.t3-composer-launcher:hover\s*\{[^}]*\bbackground\s*:\s*var\(--background-modifier-hover\)/);
  assert.match(css,/\.t3-composer-launcher:focus-visible\s*\{[^}]*--background-modifier-border-focus\b/);
});
