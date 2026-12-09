(() => {
  'use strict';
  const website = 'https://wisdomscreen.pro';
  const api = location.origin === website ? 'https://serv2-linux.tail68bd87.ts.net:8443' : location.origin;
  const photos = new Set([
    'assets/photos/custom-screen-doors/coastal-breeze-approved.webp',
    'assets/photos/screen-lanai-patio.jpeg',
    'assets/photos/gutter-black-roofline-detail.jpeg',
  ]);
  const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const validSlug = value => typeof value === 'string' && value.length <= 80 && slugPattern.test(value);
  const isText = value => typeof value === 'string' && value.trim().length > 0;
  const title = document.querySelector('#blog-title');
  const status = document.querySelector('#blog-status');
  const content = document.querySelector('#blog-content');
  const back = document.querySelector('#all-posts');
  const page = new URL(location.href);
  const dateFormat = new Intl.DateTimeFormat('en-US', {dateStyle: 'long', timeZone: 'America/New_York'});

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function link(text, url) {
    const anchor = element('a', text);
    anchor.href = url;
    return anchor;
  }

  function date(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw Error('Invalid publication date');
    const node = element('time', dateFormat.format(new Date(value)));
    node.dateTime = value;
    return node;
  }

  function mediaFigure(item) {
    if (!item || typeof item.url !== 'string' || !isText(item.caption)) return null;
    const figure = element('figure');
    if (item.type === 'image') {
      const path = item.url.slice(website.length + 1);
      if (!item.url.startsWith(website + '/') || !photos.has(path) || !isText(item.alt)) return null;
      const img = element('img');
      img.alt = item.alt;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = path;
      figure.append(img);
    } else if (item.type === 'video') {
      const match = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(item.url);
      if (!match) return null;
      const button = element('button', 'Load video player');
      button.type = 'button';
      button.className = 'button button-red';
      button.setAttribute('aria-label', 'Load video player for ' + item.caption);
      button.addEventListener('click', () => {
        const player = element('iframe');
        player.title = item.caption;
        player.referrerPolicy = 'strict-origin-when-cross-origin';
        player.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
        player.allow = 'encrypted-media; fullscreen';
        player.allowFullscreen = true;
        player.src = 'https://www.youtube-nocookie.com/embed/' + match[1];
        button.replaceWith(player);
        player.focus();
      }, {once: true});
      figure.append(button, link('Watch on YouTube', item.url));
    } else {
      return null;
    }
    figure.append(element('figcaption', item.caption));
    return figure;
  }

  function showPost(post, slug) {
    if (post?.slug !== slug || !isText(post.title) || !isText(post.body) || !Array.isArray(post.media)) {
      throw Error('Invalid post');
    }
    const article = element('article');
    article.setAttribute('aria-labelledby', 'blog-title');
    const body = element('p', post.body);
    body.className = 'post-body';
    article.append(date(post.publishedAt), body);
    for (const item of post.media) {
      const figure = mediaFigure(item);
      if (figure) article.append(figure);
    }
    title.textContent = post.title;
    document.title = post.title + ' | Everything Screen and Gutters';
    document.querySelector('link[rel="canonical"]').href = website + '/blog.html?post=' + slug;
    content.append(article);
  }

  function showList(data) {
    if (!Array.isArray(data?.posts)) throw Error('Invalid posts');
    if (!data.posts.length) {
      status.textContent = 'No posts have been published yet.';
      return;
    }
    const list = element('ul');
    for (const post of data.posts) {
      if (!validSlug(post?.slug) || !isText(post.title)) throw Error('Invalid post');
      const heading = element('h2');
      heading.append(link(post.title, 'blog.html?post=' + post.slug));
      const item = element('li');
      item.append(heading, date(post.publishedAt));
      list.append(item);
    }
    content.append(list);
    if (typeof data.nextCursor === 'string' && data.nextCursor.length <= 256 && data.nextCursor) {
      content.append(link('Older posts', 'blog.html?cursor=' + encodeURIComponent(data.nextCursor)));
    }
  }

  async function load() {
    // Preserve the raw spelling of route fields for the canonical slug check.
    const campaignKeys = new Set(['gclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_id',
      'utm_term', 'utm_content', 'utm_source_platform', 'utm_creative_format', 'utm_marketing_tactic']);
    const routeQuery = page.search.slice(1).split('&')
      .filter(field => !campaignKeys.has(field.split('=', 1)[0])).join('&');
    page.search = routeQuery ? '?' + routeQuery : '';
    const slug = page.searchParams.get('post');
    const cursor = page.searchParams.get('cursor');
    back.hidden = !page.search;
    let path = '/blog/posts';
    if (slug !== null && validSlug(slug) && page.search === '?post=' + slug) {
      path += '/' + slug;
    } else if (cursor && cursor.length <= 256 && page.searchParams.size === 1) {
      path += '?cursor=' + encodeURIComponent(cursor);
    } else if (page.search) {
      status.textContent = 'This blog link is unavailable.';
      return;
    }
    status.textContent = 'Loading…';
    try {
      const response = await fetch(api + path, {
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
        signal: AbortSignal.timeout(12000),
      });
      if (slug && response.status === 404) {
        status.textContent = 'This post is unavailable.';
        return;
      }
      if (!response.ok) throw Error('Blog unavailable');
      const data = await response.json();
      status.textContent = '';
      if (slug === null) showList(data);
      else showPost(data, slug);
    } catch {
      status.textContent = 'The blog could not be loaded. Please try again.';
      content.replaceChildren(link('Try again', 'blog.html' + page.search));
    }
  }
  load();
})();
