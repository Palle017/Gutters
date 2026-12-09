import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

const site = new URL('../site/', import.meta.url);

test('screen types explains when each mesh is useful and keeps the estimate path', async () => {
  const page = await readFile(new URL('screen-types.html', site), 'utf8');
  const doc = new JSDOM(page).window.document;
  const main = doc.querySelector('main');
  const options = [...main.querySelectorAll('.service-checklist li')];

  assert.deepEqual(options.map(option => option.querySelector('strong').textContent), [
    'Standard screen', 'Fine no-see-um mesh', 'Ultra Screen'
  ]);
  assert.match(options[0].textContent, /budget/i);
  assert.match(options[1].textContent, /smaller openings.*tiny insects/i);
  assert.match(options[2].textContent, /John.*recommends.*mildew resistance built into the mesh/is);
  assert.doesNotMatch(main.textContent, /\$\d|warrant|guarantee|industry.leading|microbial|mildew.proof/i);
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.equal(doc.querySelector('link[rel="canonical"]').href, 'https://wisdomscreen.pro/screen-types.html');
  assert.ok(main.querySelector('#ultra-screen'));
  assert.ok(main.querySelector('a[href="estimate.html"]'));
  assert.ok(doc.querySelector('a[href="tel:+12393553686"]'));

  const overview = await readFile(new URL('screens.html', site), 'utf8');
  const screens = new JSDOM(overview).window.document;
  assert.ok(screens.querySelector('main a[href="screen-types.html"]'));
});
