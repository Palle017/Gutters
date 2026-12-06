import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {BLOG_IMAGES, isBlogSlug, validateBlogPost} from '../src/blog-content.mjs';

const image = {type: 'image', url: BLOG_IMAGES[0], alt: 'Synthetic diagram', caption: 'Test detail'};
const video = {type: 'video', url: 'https://www.youtube.com/watch?v=Test_000-01', caption: 'Test clip'};
const sample = {title: 'Test title', body: 'First line.\nSecond line.', media: [image, video]};
const invalid = value => assert.throws(() => validateBlogPost(value), {status: 400});

test('blog slugs have a single bounded canonical spelling', () => {
  for (const slug of ['a', '0', 'test-post-2026', 'a'.repeat(80)]) assert.equal(isBlogSlug(slug), true);
  for (const slug of ['', '-a', 'a-', 'a--b', 'Test', 'straße', 'a/b', 'a%2Db', 'a?x', 'a#x', 'a\n',
    'a'.repeat(81), undefined, null, 123]) assert.equal(isBlogSlug(slug), false);
});

test('blog accepts only bounded plain text and captioned references', () => {
  assert.deepEqual(validateBlogPost({...sample, title: '  Test title ', body: 'First line.\r\nSecond line.'}), sample);
  assert.deepEqual(validateBlogPost({...sample, media: []}).media, []);
  invalid({...sample, published: true});
  invalid({...sample, body: ' '});
  invalid({...sample, title: 'two\nlines'});
  invalid({...sample, title: 'x'.repeat(121)});
  invalid({...sample, body: 'x'.repeat(8001)});
  invalid({...sample, body: '<b>Test</b>'});
  invalid({...sample, body: 'text\u0000'});
  invalid({...sample, body: 'text\u202e'});
  invalid({...sample, media: Array(9).fill(image)});
  invalid({...sample, media: [null]});
  invalid({...sample, media: [{...image, alt: ''}]});
  invalid({...sample, media: [{...image, alt: 'a'.repeat(241)}]});
  invalid({...sample, media: [{...video, caption: ' '}]});
  invalid({...sample, media: [{...video, caption: 'a'.repeat(321)}]});
  assert.throws(() => validateBlogPost({...sample, body: '山'.repeat(7900)}), {status: 413});
});

test('file uploads, embed markup, and arbitrary image references are rejected', () => {
  invalid({...sample, media: [{type: 'file', filename: 'test.png', bytes: 'AA=='}]});
  invalid({...sample, media: [{...image, bytes: 'AA=='}]});
  invalid({...sample, media: [{...video, html: '<iframe></iframe>'}]});
  const urls = [
    'data:image/png;base64,AA==', 'blob:test', '/assets/photos/private.jpeg',
    image.url + '?size=1', image.url + '#image', image.url.replace('https:', 'http:'),
    image.url.replace('https://', 'https://user@'), image.url.replace('.webp', '.svg'),
    image.url.replace('wisdomscreen.pro/', 'wisdomscreen.pro.test.invalid/'), image.url.replace('/photos/', '/image/../photos/'),
  ];
  for (const url of urls) invalid({...sample, media: [{...image, url}]});
});

test('video references match the complete fixed watch URL', () => {
  for (const url of [
    video.url + '&list=test', video.url + '#t=5', video.url + '\n', video.url + 'x',
    video.url.replace('www.youtube.com', 'www.youtube.com.test.invalid'),
    video.url.replace('/watch?v=', '/embed/'), video.url.replace('www.', 'username@www.'),
    video.url.replace('Test_000-01', '%54est_000-01'), video.url.replace('https:', 'http:'),
    'https://youtu.be/Test_000-01', 'javascript:void(0)',
  ]) invalid({...sample, media: [{...video, url}]});
});

test('catalogue references resolve to the reviewed public image bytes with bounded sizes and matching formats', () => {
  const hashes = {
    'custom-screen-doors/coastal-breeze-approved.webp': '57e70e7ea15be1f9c189f034c442d7f454ae8a492a6fe8b72310e335dc1c076a',
    'screen-lanai-patio.jpeg': 'c01fd56e599b8a9ac00316beacbd0aeea68decf682c1a02f76f674767671ae57',
    'gutter-black-roofline-detail.jpeg': 'db368391d7c545867edddd819844d9fded664640dfc5a51ce9bb71d37dedfc74',
  };
  const prefix = 'https://wisdomscreen.pro/assets/photos/';
  assert.deepEqual(BLOG_IMAGES, Object.keys(hashes).map(file => prefix + file));
  for (const [file, digest] of Object.entries(hashes)) {
    const bytes = readFileSync(new URL('../../site/assets/photos/' + file, import.meta.url));
    assert.ok(bytes.length >= 32 && bytes.length <= 1024 * 1024, file);
    if (file.endsWith('.webp')) {
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    } else {
      assert.ok(file.endsWith('.jpeg'));
      assert.equal(bytes.readUInt16BE(0), 0xffd8);
      assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9);
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, file);
  }
});
