import {exactKeys, fail} from './protocol.mjs';

// Reviewed, already-public website artwork. Adding a file requires a source
// change and a matching content check in the catalogue test.
const photos = 'https://wisdomscreen.pro/assets/photos/';
export const BLOG_IMAGES = Object.freeze([
  photos + 'custom-screen-doors/coastal-breeze-approved.webp',
  photos + 'screen-lanai-patio.jpeg',
  photos + 'gutter-black-roofline-detail.jpeg',
]);

const youtubeWatch = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/;
const forbiddenText = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|<\s*[a-z!?/]/iu;

export function isBlogSlug(value) {
  return typeof value === 'string' && value.length <= 80
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function plainText(value, limit, multiline = false) {
  if (typeof value !== 'string' || value.length > limit) throw fail(400, 'invalid_blog_text');
  const text = value.replaceAll('\r\n', '\n');
  if (!text.trim() || !text.isWellFormed() || forbiddenText.test(text)
      || (!multiline && /[\n\u2028\u2029]/u.test(text))) {
    throw fail(400, 'invalid_blog_text');
  }
  return text.trim();
}

function validateMedia(item) {
  if (item?.type === 'image') {
    exactKeys(item, ['type', 'url', 'alt', 'caption']);
    if (!BLOG_IMAGES.includes(item.url)) throw fail(400, 'unapproved_blog_image');
    return {
      type: 'image', url: item.url,
      alt: plainText(item.alt, 240), caption: plainText(item.caption, 320),
    };
  }
  if (item?.type === 'video') {
    exactKeys(item, ['type', 'url', 'caption']);
    if (typeof item.url !== 'string' || !youtubeWatch.test(item.url)) {
      throw fail(400, 'invalid_blog_video');
    }
    return {type: 'video', url: item.url, caption: plainText(item.caption, 320)};
  }
  throw fail(400, 'unsupported_blog_media');
}

export function validateBlogPost(input) {
  exactKeys(input, ['title', 'body', 'media']);
  if (!Array.isArray(input.media) || input.media.length > 8) throw fail(400, 'invalid_blog_media');
  const post = {
    title: plainText(input.title, 120),
    body: plainText(input.body, 8000, true),
    media: input.media.map(validateMedia),
  };
  // Leave room for the owner mutation envelope in the service's 24,000-byte JSON limit.
  if (Buffer.byteLength(JSON.stringify(post)) > 23000) throw fail(413, 'blog_post_too_large');
  return post;
}
