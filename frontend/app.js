/* Inkwell — single-page frontend for the blog platform */

const state = {
  token: localStorage.getItem('token') || null,
  user: null,
};

const appEl = document.getElementById('app');
const navEl = document.getElementById('nav');
const toastEl = document.getElementById('toast');

const MAX_PHOTOS = 4;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_TAGS = 5;

/* ---------- DOM helpers ---------- */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function avatar(name, size = '') {
  const clean = String(name || '?').trim();
  const letter = (clean.charAt(0) || '?').toUpperCase();
  let hue = 0;
  for (let i = 0; i < clean.length; i++) hue = (hue * 31 + clean.charCodeAt(i)) % 360;
  const node = el('span', { class: `avatar ${size}`.trim(), 'aria-hidden': 'true' }, letter);
  node.style.background = `linear-gradient(135deg, hsl(${hue} 68% 56%), hsl(${(hue + 42) % 360} 68% 44%))`;
  return node;
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (toastEl.hidden = true), 2600);
}

function formatDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/* ---------- markdown (all text is escaped first, so it is safe) ---------- */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineMd(text) {
  const codes = [];
  let s = escapeHtml(text).replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
  return s;
}

function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let list = null; // { type: 'ul' | 'ol', items: [] }
  let quote = [];
  let code = null; // { lines: [] }

  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inlineMd).join('<br>')}</p>`); para = []; } };
  const flushList = () => {
    if (list) { out.push(`<${list.type}>${list.items.map((i) => `<li>${inlineMd(i)}</li>`).join('')}</${list.type}>`); list = null; }
  };
  const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${quote.map(inlineMd).join('<br>')}</blockquote>`); quote = []; } };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  for (const raw of lines) {
    const fence = raw.match(/^\s*```\s*[\w+-]*\s*$/);
    if (code) {
      if (fence) { out.push(`<pre><code>${escapeHtml(code.lines.join('\n'))}</code></pre>`); code = null; }
      else code.lines.push(raw);
      continue;
    }
    if (fence) { flushAll(); code = { lines: [] }; continue; }

    if (!raw.trim()) { flushAll(); continue; }

    const heading = raw.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      flushAll();
      const level = Math.min(heading[1].length, 4);
      out.push(`<h${level}>${inlineMd(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s{0,3}(-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) { flushAll(); out.push('<hr>'); continue; }

    const q = raw.match(/^\s{0,3}>\s?(.*)$/);
    if (q) { flushPara(); flushList(); quote.push(q[1]); continue; }

    const ul = raw.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      flushPara(); flushQuote();
      if (!list || list.type !== 'ul') { flushList(); list = { type: 'ul', items: [] }; }
      list.items.push(ul[1]);
      continue;
    }

    const ol = raw.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ol) {
      flushPara(); flushQuote();
      if (!list || list.type !== 'ol') { flushList(); list = { type: 'ol', items: [] }; }
      list.items.push(ol[1]);
      continue;
    }

    flushList(); flushQuote();
    para.push(raw);
  }
  if (code) out.push(`<pre><code>${escapeHtml(code.lines.join('\n'))}</code></pre>`);
  flushAll();
  return out.join('\n');
}

// Markdown to one plain line, for card excerpts and search previews.
function plainText(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function homeUrl(q = '', tag = '') {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (tag) p.set('tag', tag);
  const s = p.toString();
  return s ? `#/?${s}` : '#/';
}

function tagPills(tags, limit = Infinity) {
  if (!tags || tags.length === 0) return null;
  const shown = tags.slice(0, limit);
  return el('div', { class: 'tag-pills' },
    shown.map((t) => el('a', { class: 'tag-pill', href: homeUrl('', t) }, `#${t}`)),
    tags.length > shown.length ? el('span', { class: 'tag-more' }, `+${tags.length - shown.length}`) : null
  );
}

function parseTagInput(value) {
  const seen = [];
  for (const part of String(value || '').split(',')) {
    const tag = part.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, ' ');
    if (tag && !seen.includes(tag)) seen.push(tag);
  }
  return seen;
}

/* ---------- API ---------- */
// The backend runs as a separate app. Its address is set in config.js (window.API_BASE).
const API_BASE = String(window.API_BASE || '').replace(/\/+$/, '');

// Turn a backend path like "/uploads/a.png" into a full URL.
function assetUrl(url) {
  if (typeof url !== 'string' || /^(https?:|data:|blob:)/.test(url)) return url;
  return API_BASE + url;
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  const res = await fetch(API_BASE + path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 204) return null;

  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }

  if (!res.ok) {
    if (res.status === 401 && state.token) logout(false);
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

/* ---------- auth state ---------- */
function setSession(token, user) {
  state.token = token;
  state.user = user;
  if (token) localStorage.setItem('token', token);
  else localStorage.removeItem('token');
  renderNav();
}

function logout(redirect = true) {
  setSession(null, null);
  if (!redirect) return;
  if ((location.hash.replace(/^#/, '') || '/') === '/') route();
  else location.hash = '#/';
}

async function loadMe() {
  if (!state.token) return;
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
  } catch {
    setSession(null, null);
  }
  renderNav();
}

/* ---------- navigation bar ---------- */
function renderNav() {
  navEl.replaceChildren();
  if (state.user) {
    navEl.append(
      el('a', { class: 'btn small', href: '#/new' }, '✍️ New post'),
      el('span', { class: 'user-chip' }, avatar(state.user.username, 'avatar-xs'), el('span', { class: 'who' }, state.user.username)),
      el('button', { class: 'btn secondary small', onclick: () => logout() }, 'Logout')
    );
  } else {
    navEl.append(
      el('a', { class: 'btn secondary small', href: '#/login' }, 'Login'),
      el('a', { class: 'btn small', href: '#/register' }, 'Sign up')
    );
  }
}

/* ---------- views ---------- */
function showLoading() {
  appEl.replaceChildren(
    el('div', { class: 'loading' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', {}, 'Loading…'))
  );
}

function statBox(value, label) {
  return el('div', { class: 'stat' }, el('span', { class: 'stat-num' }, String(value)), el('span', { class: 'stat-label' }, label));
}

function featureItem(icon, title, text) {
  return el('div', { class: 'feature' },
    el('span', { class: 'feature-icon', 'aria-hidden': 'true' }, icon),
    el('div', {}, el('h3', {}, title), el('p', {}, text))
  );
}

async function renderHome(q = '', tag = '') {
  showLoading();
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (tag) query.set('tag', tag);
  const listPath = '/api/posts' + (query.toString() ? `?${query}` : '');

  let allPosts, posts, tags;
  try {
    [{ posts: allPosts }, { posts }, { tags }] = await Promise.all([
      api('/api/posts'),
      api(listPath),
      api('/api/tags'),
    ]);
  } catch (err) {
    appEl.replaceChildren(el('div', { class: 'card empty' }, el('p', {}, err.message)));
    return;
  }
  appEl.replaceChildren();
  document.title = 'Inkwell — Blog Platform';

  const totalComments = allPosts.reduce((sum, p) => sum + (p.commentCount || 0), 0);
  const totalPhotos = allPosts.reduce((sum, p) => sum + (p.images?.length || 0), 0);
  const totalLikes = allPosts.reduce((sum, p) => sum + (p.likeCount || 0), 0);

  const hero = el('section', { class: 'hero' },
    el('div', { class: 'hero-copy' },
      el('span', { class: 'eyebrow' }, '✦ A place for ideas'),
      el('h1', {}, 'Stories worth ', el('em', {}, 'reading'), '.'),
      el('p', { class: 'hero-sub' }, 'Write posts with Markdown, add photos if you like, add tags, and talk with readers in the comments.'),
      el('div', { class: 'hero-actions' },
        state.user
          ? el('a', { class: 'btn', href: '#/new' }, '✍️ Write a post')
          : el('a', { class: 'btn', href: '#/register' }, 'Start writing'),
        state.user
          ? null
          : el('a', { class: 'btn secondary', href: '#/login' }, 'I already have an account')
      )
    ),
    el('div', { class: 'hero-stats' },
      statBox(allPosts.length, allPosts.length === 1 ? 'Post' : 'Posts'),
      statBox(totalPhotos, totalPhotos === 1 ? 'Photo' : 'Photos'),
      statBox(totalLikes, totalLikes === 1 ? 'Like' : 'Likes'),
      statBox(totalComments, totalComments === 1 ? 'Comment' : 'Comments')
    )
  );
  appEl.append(hero);

  appEl.append(
    el('div', { class: 'features' },
      featureItem('✍️', 'Write posts', 'Use Markdown with live preview. Edit or delete later.'),
      featureItem('🖼️', 'Add photos', 'Attach up to 4 photos to a post. It is optional.'),
      featureItem('🏷️', 'Search and tags', 'Find posts by word, author or tag.'),
      featureItem('💬', 'Like and comment', 'Support writers and join the talk.')
    )
  );

  const filtering = !!(q || tag);

  // ----- search and tag filter -----
  function go(nextQ, nextTag) {
    const target = homeUrl(nextQ, nextTag);
    if (location.hash === target || (!location.hash && target === '#/')) renderHome(nextQ, nextTag);
    else location.hash = target;
  }

  if (allPosts.length > 0) {
    const searchInput = el('input', {
      type: 'search', name: 'q', value: q, maxlength: '100',
      placeholder: 'Search posts, authors or tags', 'aria-label': 'Search posts',
    });
    const searchForm = el('form', { class: 'search-form', role: 'search', novalidate: true },
      searchInput,
      el('button', { class: 'btn', type: 'submit' }, 'Search')
    );
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      go(searchInput.value.trim(), tag);
    });

    const shownTags = tags.slice(0, 12);
    if (tag && !shownTags.some((t) => t.tag === tag)) shownTags.unshift({ tag, count: 0 });

    const discover = el('section', { class: 'discover card' }, searchForm);
    if (shownTags.length > 0) {
      discover.append(
        el('div', { class: 'discover-tags' },
          el('span', { class: 'discover-label' }, 'Tags'),
          el('div', { class: 'tag-row' },
            el('a', { class: `tag-chip${tag ? '' : ' active'}`, href: homeUrl(q, '') }, 'All'),
            shownTags.map((t) =>
              el('a', { class: `tag-chip${tag === t.tag ? ' active' : ''}`, href: homeUrl('', t.tag) },
                `#${t.tag}`,
                t.count ? el('span', { class: 'tag-count' }, String(t.count)) : null
              )
            )
          )
        )
      );
    }
    appEl.append(discover);
  }

  const head = el('div', { class: 'section-head' },
    el('h2', {}, filtering ? 'Search results' : 'Latest posts'),
    el('span', { class: 'count' }, filtering
      ? `${posts.length} found`
      : (posts.length ? `${posts.length} published` : ''))
  );
  appEl.append(head);

  if (filtering) {
    appEl.append(
      el('p', { class: 'filter-note' },
        'Showing ', q ? `results for “${q}”` : 'posts', tag ? ` tagged #${tag}` : '', '. ',
        el('a', { href: '#/' }, 'Clear filters')
      )
    );
  }

  if (allPosts.length === 0) {
    appEl.append(
      el('div', { class: 'card empty' },
        el('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '✍️'),
        el('h2', {}, 'No posts yet'),
        el('p', {}, 'Be the first to share something with the world.'),
        state.user
          ? el('a', { class: 'btn', href: '#/new' }, 'Write the first post')
          : el('a', { class: 'btn', href: '#/register' }, 'Sign up and write')
      )
    );
    return;
  }

  if (posts.length === 0) {
    appEl.append(
      el('div', { class: 'card empty' },
        el('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '🔍'),
        el('h2', {}, 'No posts found'),
        el('p', {}, 'Try a different word or tag.'),
        el('a', { class: 'btn', href: '#/' }, 'Clear filters')
      )
    );
    return;
  }

  const grid = el('div', { class: 'post-grid' });
  for (const post of posts) {
    const text = plainText(post.content);
    const excerpt = text.length > 220 ? text.slice(0, 220).trimEnd() + '…' : text;
    const commentsLabel = post.commentCount === 1 ? '1 comment' : `${post.commentCount} comments`;
    const likeCount = post.likeCount || 0;
    const cover = post.images && post.images[0];
    const photoCount = post.images ? post.images.length : 0;
    grid.append(
      el('article', { class: 'card post-card' },
        cover
          ? el('a', { class: 'card-cover', href: `#/posts/${post.id}`, 'aria-hidden': 'true', tabindex: '-1' },
              el('img', { src: assetUrl(cover.url), alt: '', loading: 'lazy' }))
          : null,
        el('div', { class: 'card-body' },
          el('div', { class: 'post-head' },
            avatar(post.author, 'avatar-sm'),
            el('div', { class: 'post-head-text' },
              el('span', { class: 'author-name' }, post.author),
              el('span', { class: 'dot' }, '·'),
              el('span', { class: 'date' }, formatDate(post.created_at))
            )
          ),
          el('h2', {}, el('a', { href: `#/posts/${post.id}` }, post.title)),
          tagPills(post.tags, 3),
          el('p', { class: 'excerpt' }, excerpt),
          el('div', { class: 'post-foot' },
            el('div', { class: 'chips' },
              el('span', { class: 'chip' }, '💬 ' + commentsLabel),
              likeCount ? el('span', { class: 'chip' }, `❤️ ${likeCount} ${likeCount === 1 ? 'like' : 'likes'}`) : null,
              photoCount ? el('span', { class: 'chip' }, `🖼️ ${photoCount}`) : null
            ),
            el('a', { class: 'read-more', href: `#/posts/${post.id}` }, 'Read post')
          )
        )
      )
    );
  }
  appEl.append(grid);
}

const EYE_ICON = '<svg class="icon-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_ICON = '<svg class="icon-eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

function authView(mode) {
  const isLogin = mode === 'login';
  const errorBox = el('div', { class: 'form-error', hidden: true });

  const usernameField = isLogin ? null : el('label', { class: 'field' },
    el('span', {}, 'Username'),
    el('input', { name: 'username', type: 'text', autocomplete: 'username', placeholder: 'janedoe', required: true })
  );
  const emailField = el('label', { class: 'field' },
    el('span', {}, 'Email'),
    el('input', { name: 'email', type: 'email', autocomplete: 'email', placeholder: 'you@example.com', required: true })
  );
  const passwordInput = el('input', {
    name: 'password', type: 'password', autocomplete: isLogin ? 'current-password' : 'new-password',
    placeholder: isLogin ? 'Your password' : 'At least 6 characters', required: true, minlength: '6'
  });
  const pwToggle = el('button', {
    type: 'button', class: 'pw-toggle', 'aria-label': 'Show password', title: 'Show password', 'aria-pressed': 'false'
  });
  pwToggle.innerHTML = EYE_ICON + EYE_OFF_ICON;
  pwToggle.addEventListener('click', () => {
    const show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    pwToggle.classList.toggle('is-on', show);
    pwToggle.setAttribute('aria-pressed', String(show));
    pwToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    pwToggle.title = show ? 'Hide password' : 'Show password';
    passwordInput.focus();
  });
  const passwordField = el('div', { class: 'field' },
    el('span', {}, 'Password'),
    el('div', { class: 'pw-wrap' }, passwordInput, pwToggle)
  );
  const submit = el('button', { class: 'btn', type: 'submit' }, isLogin ? 'Login' : 'Create account');

  const form = el('form', { novalidate: true },
    errorBox,
    usernameField,
    emailField,
    passwordField,
    submit
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    submit.disabled = true;
    const fd = new FormData(form);
    const body = { email: fd.get('email'), password: fd.get('password') };
    if (!isLogin) body.username = fd.get('username');

    try {
      const data = await api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      setSession(data.token, data.user);
      toast(isLogin ? 'Welcome back!' : 'Account created!');
      location.hash = '#/';
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  appEl.replaceChildren(
    el('div', { class: 'auth-wrap' },
      el('div', { class: 'card auth-card' },
        el('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'I'),
        el('h1', {}, isLogin ? 'Welcome back' : 'Join Inkwell'),
        el('p', { class: 'sub' }, isLogin ? 'Log in to write and comment.' : 'Create a free account to start writing.'),
        form,
        el('p', { class: 'switch' },
          isLogin ? 'New here? ' : 'Already have an account? ',
          el('a', { href: isLogin ? '#/register' : '#/login' }, isLogin ? 'Create an account' : 'Log in')
        )
      )
    )
  );
}

async function renderEditor(postId = null) {
  if (!state.user) { location.hash = '#/login'; return; }
  let post = null;
  if (postId) {
    showLoading();
    try {
      ({ post } = await api(`/api/posts/${postId}`));
    } catch (err) {
      appEl.replaceChildren(el('div', { class: 'card empty' }, el('p', {}, err.message),
        el('a', { class: 'btn', href: '#/' }, 'Back to home'))); return;
    }
    if (post.authorId !== state.user.id) {
      appEl.replaceChildren(el('div', { class: 'card empty' }, el('p', {}, 'You can only edit your own posts.'),
        el('a', { class: 'btn', href: `#/posts/${post.id}` }, 'Back to post'))); return;
    }
  }

  const errorBox = el('div', { class: 'form-error', hidden: true });
  const titleInput = el('input', { name: 'title', type: 'text', maxlength: '200', placeholder: 'Post title', required: true });
  const contentInput = el('textarea', { name: 'content', class: 'tall', maxlength: '20000', placeholder: 'Write your story…', required: true });
  const tagsInput = el('input', { name: 'tags', type: 'text', maxlength: '150', placeholder: 'tech, coding, life' });
  if (post) {
    titleInput.value = post.title;
    contentInput.value = post.content;
    tagsInput.value = (post.tags || []).join(', ');
  }

  // ----- optional tags -----
  const tagsField = el('label', { class: 'field' },
    el('span', {}, 'Tags ', el('em', { class: 'optional' }, 'optional')),
    tagsInput,
    el('p', { class: 'field-help' }, `Add up to ${MAX_TAGS} tags, separated by commas. Tags help readers find your post.`)
  );

  // ----- markdown write / preview tabs -----
  const previewPane = el('div', { class: 'md-preview markdown', hidden: true });
  const writeTab = el('button', { type: 'button', class: 'md-tab active', 'aria-pressed': 'true' }, 'Write');
  const previewTab = el('button', { type: 'button', class: 'md-tab', 'aria-pressed': 'false' }, 'Preview');

  function setMode(mode) {
    const preview = mode === 'preview';
    if (preview) {
      previewPane.innerHTML = renderMarkdown(contentInput.value) || '<p class="muted">Nothing to preview yet. Write some text first.</p>';
    }
    contentInput.hidden = preview;
    previewPane.hidden = !preview;
    writeTab.classList.toggle('active', !preview);
    previewTab.classList.toggle('active', preview);
    writeTab.setAttribute('aria-pressed', String(!preview));
    previewTab.setAttribute('aria-pressed', String(preview));
  }
  writeTab.addEventListener('click', () => setMode('write'));
  previewTab.addEventListener('click', () => setMode('preview'));

  const contentField = el('div', { class: 'field' },
    el('span', {}, 'Content'),
    el('div', { class: 'md-tabs' }, writeTab, previewTab),
    contentInput,
    previewPane,
    el('p', { class: 'field-help' }, 'Markdown works: # heading, **bold**, *italic*, - list, `code`, [link](https://…). Click Preview to check the look.')
  );

  // ----- optional photos -----
  const existingPhotos = post && post.images ? post.images.map((i) => ({ id: i.id, url: i.url })) : [];
  const keptIds = new Set(existingPhotos.map((i) => i.id));
  const newPhotos = []; // { data, preview }

  const previews = el('div', { class: 'photo-previews' });
  const photoHint = el('p', { class: 'photo-hint' });
  const fileInput = el('input', { type: 'file', accept: PHOTO_TYPES.join(','), multiple: true, hidden: true });
  const addBtn = el('button', { type: 'button', class: 'btn secondary small' }, '📷 Add photos');
  addBtn.addEventListener('click', () => fileInput.click());

  function renderPreviews() {
    const kept = existingPhotos.filter((i) => keptIds.has(i.id));
    const total = kept.length + newPhotos.length;
    previews.replaceChildren(
      ...kept.map((img) => el('div', { class: 'photo-tile' },
        el('img', { src: assetUrl(img.url), alt: 'Attached photo' }),
        el('button', {
          type: 'button', class: 'photo-remove', 'aria-label': 'Remove photo',
          onclick: () => { keptIds.delete(img.id); renderPreviews(); }
        }, '×')
      )),
      ...newPhotos.map((img, idx) => el('div', { class: 'photo-tile' },
        el('img', { src: img.preview, alt: 'New photo' }),
        el('button', {
          type: 'button', class: 'photo-remove', 'aria-label': 'Remove photo',
          onclick: () => { newPhotos.splice(idx, 1); renderPreviews(); }
        }, '×')
      ))
    );
    addBtn.disabled = total >= MAX_PHOTOS;
    photoHint.textContent = total >= MAX_PHOTOS
      ? 'You reached the limit of 4 photos.'
      : `${total} of ${MAX_PHOTOS} photos added. Photos are optional.`;
  }

  fileInput.addEventListener('change', async () => {
    const files = Array.from(fileInput.files || []);
    for (const file of files) {
      if (keptIds.size + newPhotos.length >= MAX_PHOTOS) {
        toast('You can add up to 4 photos.');
        break;
      }
      if (!PHOTO_TYPES.includes(file.type)) {
        toast('Only JPG, PNG, GIF or WebP photos are allowed.');
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        toast('Each photo must be 2 MB or smaller.');
        continue;
      }
      const data = await readFileAsDataUrl(file);
      if (data) newPhotos.push({ data, preview: data });
    }
    fileInput.value = '';
    renderPreviews();
  });

  const photoField = el('div', { class: 'field photo-field' },
    el('span', {}, 'Photos ', el('em', { class: 'optional' }, 'optional')),
    el('div', { class: 'photo-actions' }, addBtn, fileInput),
    el('p', { class: 'field-help' }, 'Add up to 4 photos to your post. JPG, PNG, GIF or WebP, up to 2 MB each. You can skip this.'),
    previews,
    photoHint
  );
  renderPreviews();

  const submit = el('button', { class: 'btn', type: 'submit' }, post ? 'Save changes' : 'Publish post');

  const form = el('form', { novalidate: true },
    errorBox,
    el('label', { class: 'field' }, el('span', {}, 'Title'), titleInput),
    tagsField,
    contentField,
    photoField,
    el('div', { class: 'form-actions' },
      submit,
      el('a', { class: 'btn secondary', href: post ? `#/posts/${post.id}` : '#/' }, 'Cancel')
    )
  );

  form.addEventListener('input', () => { errorBox.hidden = true; });
  fileInput.addEventListener('change', () => { errorBox.hidden = true; });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    submit.disabled = true;
    const kept = existingPhotos.filter((i) => keptIds.has(i.id)).map((i) => ({ id: i.id }));
    const tags = parseTagInput(tagsInput.value);
    if (tags.length > MAX_TAGS) {
      errorBox.textContent = `You can add up to ${MAX_TAGS} tags.`;
      errorBox.hidden = false;
      submit.disabled = false;
      return;
    }
    const body = {
      title: titleInput.value,
      content: contentInput.value,
      tags,
      images: [...kept, ...newPhotos.map((i) => i.data)],
    };
    try {
      const data = post
        ? await api(`/api/posts/${post.id}`, { method: 'PUT', body })
        : await api('/api/posts', { method: 'POST', body });
      toast(post ? 'Post updated.' : 'Post published!');
      location.hash = `#/posts/${data.post.id}`;
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
      submit.disabled = false;
    }
  });

  appEl.replaceChildren(
    el('a', { class: 'back', href: post ? `#/posts/${post.id}` : '#/' }, '← Back'),
    el('div', { class: 'editor-layout' },
      el('div', { class: 'card editor-card' },
        el('div', { class: 'editor-head' },
          el('span', { class: 'eyebrow' }, post ? '✏️ Edit post' : '✍️ New post'),
          el('h1', {}, post ? 'Edit your post' : 'Create a new post'),
          el('p', {}, post
            ? 'Update the title, tags, text, or photos.'
            : 'Give your post a title, write your story in Markdown, add tags and photos if you like.')
        ),
        form
      ),
      el('aside', { class: 'card editor-side' },
        el('h3', {}, 'Quick tips'),
        el('ul', { class: 'tips' },
          el('li', {}, 'Use a short, clear title.'),
          el('li', {}, 'Markdown: # heading, **bold**, - list, `code`.'),
          el('li', {}, 'Click Preview to see the post before you publish.'),
          el('li', {}, 'Add up to 5 tags so readers can find your post.'),
          el('li', {}, 'Photos are optional. Add up to 4.'),
          el('li', {}, 'You can edit or delete your post later.')
        )
      )
    )
  );
}

function openLightbox(url) {
  const overlay = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo' },
    el('img', { src: url, alt: 'Photo' }),
    el('button', { class: 'lightbox-close', 'aria-label': 'Close photo' }, '×')
  );
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  }
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
}

function imageGallery(images) {
  if (!images || images.length === 0) return null;
  return el('div', { class: `gallery gallery-${Math.min(images.length, 4)}` },
    images.map((img) =>
      el('button', { type: 'button', class: 'gallery-item', 'aria-label': 'Open photo', onclick: () => openLightbox(assetUrl(img.url)) },
        el('img', { src: assetUrl(img.url), alt: 'Photo from this post', loading: 'lazy' })
      )
    )
  );
}

async function renderPost(id) {
  showLoading();
  let post, comments;
  try {
    [{ post }, { comments }] = await Promise.all([
      api(`/api/posts/${id}`),
      api(`/api/posts/${id}/comments`),
    ]);
  } catch (err) {
    appEl.replaceChildren(el('div', { class: 'card empty' }, el('p', {}, err.message),
      el('a', { class: 'btn', href: '#/' }, 'Back to home')));
    return;
  }

  const isOwner = state.user && state.user.id === post.authorId;
  const actions = isOwner ? el('div', { class: 'post-actions' }) : null;
  if (isOwner) {
    actions.append(
      el('a', { class: 'btn secondary small', href: `#/edit/${post.id}` }, '✏️ Edit'),
      el('button', { class: 'btn danger small', onclick: deletePost }, 'Delete')
    );
  }

  async function deletePost() {
    if (!confirm('Delete this post and all its comments?')) return;
    try {
      await api(`/api/posts/${post.id}`, { method: 'DELETE' });
      toast('Post deleted.');
      location.hash = '#/';
    } catch (err) {
      toast(err.message);
    }
  }

  const bylineMeta = formatDate(post.created_at) +
    (post.updated_at !== post.created_at ? ` · edited ${formatDate(post.updated_at)}` : '');

  // ----- like button -----
  const likeBtn = el('button', { type: 'button', class: 'like-btn' });
  function paintLike() {
    likeBtn.classList.toggle('liked', !!post.likedByMe);
    likeBtn.replaceChildren(
      el('span', { class: 'like-heart', 'aria-hidden': 'true' }, post.likedByMe ? '❤️' : '🤍'),
      el('span', {}, `${post.likeCount} ${post.likeCount === 1 ? 'like' : 'likes'}`)
    );
    likeBtn.setAttribute('aria-pressed', String(!!post.likedByMe));
    likeBtn.setAttribute('aria-label', post.likedByMe ? 'Unlike this post' : 'Like this post');
  }
  paintLike();
  likeBtn.addEventListener('click', async () => {
    if (!state.user) { toast('Log in to like posts.'); return; }
    if (likeBtn.disabled) return;
    likeBtn.disabled = true;
    try {
      const res = await api(`/api/posts/${post.id}/like`, { method: post.likedByMe ? 'DELETE' : 'POST' });
      post.likedByMe = res.liked;
      post.likeCount = res.likeCount;
      paintLike();
    } catch (err) {
      toast(err.message);
    } finally {
      likeBtn.disabled = false;
    }
  });

  const contentEl = el('div', { class: 'post-content markdown' });
  contentEl.innerHTML = renderMarkdown(post.content);

  const article = el('article', { class: 'card post-detail' },
    el('h1', {}, post.title),
    el('div', { class: 'byline' },
      avatar(post.author),
      el('div', { class: 'byline-text' },
        el('span', { class: 'byline-name' }, post.author),
        el('span', { class: 'byline-meta' }, bylineMeta)
      ),
      likeBtn
    ),
    post.tags && post.tags.length
      ? el('div', { class: 'post-tags' }, post.tags.map((t) => el('a', { class: 'tag-pill', href: homeUrl('', t) }, `#${t}`)))
      : null,
    contentEl,
    imageGallery(post.images),
    actions
  );

  const commentList = el('div', { class: 'comment-list' });
  if (comments.length === 0) {
    commentList.append(el('p', { class: 'muted' }, 'No comments yet. Start the conversation.'));
  }
  for (const c of comments) {
    const canDelete = state.user && (state.user.id === c.authorId || isOwner);
    const head = el('div', { class: 'comment-head' },
      el('span', { class: 'author' }, c.author),
      el('span', { class: 'comment-meta' },
        el('span', {}, formatDate(c.created_at)),
        canDelete
          ? el('button', { class: 'btn ghost', onclick: () => deleteComment(c) }, 'Delete')
          : null
      )
    );
    commentList.append(
      el('div', { class: 'comment', 'data-id': c.id },
        avatar(c.author, 'avatar-sm'),
        el('div', { class: 'comment-bubble' }, head, el('p', { class: 'comment-body' }, c.content))
      )
    );
  }

  async function deleteComment(comment) {
    if (!confirm('Delete this comment?')) return;
    try {
      await api(`/api/comments/${comment.id}`, { method: 'DELETE' });
      toast('Comment deleted.');
      renderPost(id);
    } catch (err) {
      toast(err.message);
    }
  }

  const commentsSection = el('section', { class: 'card comments' },
    el('div', { class: 'comments-head' },
      el('h2', {}, 'Comments'),
      el('span', { class: 'chip' }, String(comments.length))
    ),
    commentList
  );

  if (state.user) {
    const textarea = el('textarea', { maxlength: '2000', placeholder: 'Write a comment…', required: true });
    const btn = el('button', { class: 'btn', type: 'submit' }, 'Post comment');
    const form = el('form', { class: 'comment-form', novalidate: true },
      el('label', { class: 'field' }, el('span', {}, 'Add a comment'), textarea),
      btn
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const content = textarea.value.trim();
      if (!content) { toast('Comment cannot be empty.'); return; }
      btn.disabled = true;
      try {
        await api(`/api/posts/${post.id}/comments`, { method: 'POST', body: { content } });
        toast('Comment posted.');
        renderPost(id);
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    });
    commentsSection.append(form);
  } else {
    commentsSection.append(
      el('p', { class: 'login-prompt' },
        el('a', { href: '#/login' }, 'Log in'), ' or ', el('a', { href: '#/register' }, 'sign up'),
        ' to join the discussion.'
      )
    );
  }

  appEl.replaceChildren(
    el('a', { class: 'back', href: '#/' }, '← All posts'),
    article,
    commentsSection
  );

  document.title = `${post.title} — Inkwell`;
}

/* ---------- router ---------- */
function route() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [hash, queryPart = ''] = raw.split('?');
  const params = new URLSearchParams(queryPart);
  document.title = 'Inkwell — Blog Platform';

  const postMatch = hash.match(/^\/posts\/(\d+)$/);
  const editMatch = hash.match(/^\/edit\/(\d+)$/);

  if (hash === '/') renderHome(params.get('q') || '', params.get('tag') || '');
  else if (hash === '/login') authView('login');
  else if (hash === '/register') authView('register');
  else if (hash === '/new') renderEditor();
  else if (editMatch) renderEditor(editMatch[1]);
  else if (postMatch) renderPost(postMatch[1]);
  else location.hash = '#/';

  window.scrollTo({ top: 0 });
}

window.addEventListener('hashchange', route);

(async function init() {
  renderNav();
  await loadMe();
  route();
})();
