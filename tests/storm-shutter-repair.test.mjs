import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

const page = 'storm-shutter-repair.html';
const site = new URL('../site/', import.meta.url);
async function readPage(filename) {
  return new JSDOM(await readFile(new URL(filename, site), 'utf8')).window.document;
}

test('visitors can find shutter repair and reach John with or without a photo', async () => {
  const doc = await readPage(page);
  const copy = doc.querySelector('main').textContent;
  assert.match(doc.querySelector('h1').textContent, /storm shutter repair/i);
  assert.match(copy, /cloth roll.down/i);
  assert.match(copy, /roll.down security shutter/i);
  assert.match(copy, /ground.level|from the ground/i);
  assert.match(copy, /label/i);
  assert.ok(doc.querySelector('main a[href="estimate.html"]'));
  assert.ok(doc.querySelector('a[href="tel:+12393553686"]'));
  assert.ok(doc.querySelector('a[href^="sms:+12393553686"]'));
  for (const entry of ['index.html', 'services.html']) {
    const listing = await readPage(entry);
    assert.ok(listing.querySelector('main a[href="' + page + '"]'), entry + ' links to shutter repair');
  }
});
