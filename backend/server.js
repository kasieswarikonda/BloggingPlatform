import express from 'express';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { hashPassword, verifyPassword, signToken, verifyToken } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

// Uploaded photos are stored as files in this folder.
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const app = express();

// The frontend runs on its own address, so the API must allow cross-origin calls.
// Set CORS_ORIGIN to your frontend URL (for example http://localhost:5500) to allow only that site.
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.use(express.json({ limit: '15mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

// ---------- helpers ----------
const now = () => new Date().toISOString();

function auth(required = true) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const payload = token ? verifyToken(token) : null;
    if (payload) {
      const user = db
        .prepare('SELECT id, username, email, created_at FROM users WHERE id = ?')
        .get(payload.sub);
      if (user) req.user = user;
    }
    if (required && !req.user) {
      return res.status(401).json({ error: 'You must be logged in.' });
    }
    next();
  };
}

function publicUser(row) {
  return { id: row.id, username: row.username, email: row.email, createdAt: row.created_at };
}

// ---------- photo helpers (optional feature) ----------
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/=]+)$/;

function detectExt(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 6 && buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function decodeImage(data) {
  if (typeof data !== 'string') return { error: 'Invalid photo data.' };
  const m = data.match(DATA_URL_RE);
  if (!m) return { error: 'Each photo must be a JPG, PNG, GIF or WebP image.' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length === 0) return { error: 'Each photo must be a JPG, PNG, GIF or WebP image.' };
  if (buf.length > MAX_IMAGE_BYTES) return { error: 'Each photo must be 2 MB or smaller.' };
  const ext = detectExt(buf);
  if (!ext) return { error: 'Each photo must be a JPG, PNG, GIF or WebP image.' };
  return { buf, ext };
}

function saveImage(buf, ext) {
  const name = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, name), buf);
  return `/uploads/${name}`;
}

function removeImageFile(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return;
  fs.unlink(path.join(UPLOADS_DIR, path.basename(url)), () => {});
}

function imagesFor(postId) {
  return db.prepare('SELECT id, url FROM post_images WHERE post_id = ? ORDER BY id ASC').all(postId);
}

function tagsFor(postId) {
  return db.prepare('SELECT tag FROM post_tags WHERE post_id = ? ORDER BY id ASC').all(postId).map((r) => r.tag);
}

function withDetails(post, userId = null) {
  if (!post) return post;
  const likedByMe = userId
    ? !!db.prepare('SELECT 1 AS x FROM post_likes WHERE post_id = ? AND user_id = ?').get(post.id, userId)
    : false;
  return { ...post, images: imagesFor(post.id), tags: tagsFor(post.id), likedByMe };
}

function likeCountFor(postId) {
  return db.prepare('SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?').get(postId).n;
}

const postSelect = `
  SELECT p.id, p.title, p.content, p.created_at, p.updated_at,
         p.user_id AS authorId, u.username AS author,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS commentCount,
         (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS likeCount
  FROM posts p JOIN users u ON u.id = p.user_id
`;

function getPost(id, userId = null) {
  return withDetails(db.prepare(postSelect + ' WHERE p.id = ?').get(id), userId);
}

// ---------- tags and search helpers ----------
const MAX_TAGS = 5;
const TAG_RE = /^[a-z0-9][a-z0-9 _-]{0,19}$/;

// Returns { tags: string[] | null } (null = field not sent) or { error }.
function parseTags(raw) {
  if (raw === undefined) return { tags: null };
  if (!Array.isArray(raw)) return { error: 'Invalid tags.' };
  if (raw.length > MAX_TAGS) return { error: `You can add up to ${MAX_TAGS} tags.` };
  const tags = [];
  for (const item of raw) {
    if (typeof item !== 'string') return { error: 'Invalid tags.' };
    const tag = item.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, ' ');
    if (!tag) continue;
    if (!TAG_RE.test(tag)) {
      return { error: 'Each tag must be 1-20 letters, numbers, spaces or hyphens.' };
    }
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > MAX_TAGS) return { error: `You can add up to ${MAX_TAGS} tags.` };
  return { tags };
}

function replaceTags(postId, tags) {
  db.prepare('DELETE FROM post_tags WHERE post_id = ?').run(postId);
  const ins = db.prepare('INSERT INTO post_tags (post_id, tag) VALUES (?, ?)');
  for (const tag of tags) ins.run(postId, tag);
}

// Escape LIKE wildcards so a search word like "100%" is matched as plain text.
function escapeLike(s) {
  return s.replace(/[\\%_]/g, '\\$&');
}

const commentSelect = `
  SELECT c.id, c.post_id AS postId, c.content, c.created_at, c.user_id AS authorId, u.username AS author
  FROM comments c JOIN users u ON u.id = c.user_id
`;

// ---------- auth routes ----------
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post('/api/auth/register', (req, res) => {
  const { username, email, password } = req.body || {};
  const name = typeof username === 'string' ? username.trim() : '';
  const mail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (!USERNAME_RE.test(name)) {
    return res.status(400).json({ error: 'Username must be 3-20 letters, numbers or underscores.' });
  }
  if (!EMAIL_RE.test(mail)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'Password must be between 6 and 100 characters.' });
  }

  if (db.prepare('SELECT id FROM users WHERE username = ?').get(name)) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(mail)) {
    return res.status(409).json({ error: 'That email is already registered.' });
  }

  const info = db
    .prepare('INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(name, mail, hashPassword(password), now());
  const user = db
    .prepare('SELECT id, username, email, created_at FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const mail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);

  if (!row || typeof password !== 'string' || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  res.json({ token: signToken(row), user: publicUser(row) });
});

app.get('/api/auth/me', auth(true), (req, res) => {
  res.json({ user: publicUser(req.user) });
});

// ---------- posts routes ----------
function validatePost(body) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  if (title.length < 1 || title.length > 200) return { error: 'Title is required (1-200 characters).' };
  if (content.length < 1 || content.length > 20000) return { error: 'Content is required (1-20000 characters).' };
  return { title, content };
}

app.get('/api/posts', auth(false), (req, res) => {
  const where = [];
  const params = [];

  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().replace(/^#+/, '').toLowerCase() : '';
  if (tag) {
    where.push("EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id = p.id AND t.tag = ?)");
    params.push(tag);
  }

  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase().slice(0, 100) : '';
  if (q) {
    const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
    for (const word of words) {
      const like = `%${escapeLike(word)}%`;
      where.push(
        `(p.title LIKE ? ESCAPE '\\' OR p.content LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id = p.id AND t.tag LIKE ? ESCAPE '\\'))`
      );
      params.push(like, like, like, like);
    }
  }

  const sql = postSelect +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY p.created_at DESC, p.id DESC';
  const posts = db.prepare(sql).all(...params).map((p) => withDetails(p, req.user?.id));
  res.json({ posts });
});

app.get('/api/tags', (_req, res) => {
  const tags = db
    .prepare('SELECT tag, COUNT(*) AS count FROM post_tags GROUP BY tag ORDER BY count DESC, tag ASC')
    .all();
  res.json({ tags });
});

app.get('/api/posts/:id', auth(false), (req, res) => {
  const post = getPost(req.params.id, req.user?.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  res.json({ post });
});

app.post('/api/posts', auth(true), (req, res) => {
  const { title, content, error } = validatePost(req.body);
  if (error) return res.status(400).json({ error });

  // Tags are optional. The user can send 0 to 5 tags.
  const { tags, error: tagError } = parseTags(req.body?.tags);
  if (tagError) return res.status(400).json({ error: tagError });

  // Photos are optional. The user can send 0 to 4 images.
  const rawImages = req.body?.images ?? [];
  if (!Array.isArray(rawImages)) return res.status(400).json({ error: 'Invalid photos.' });
  if (rawImages.length > MAX_IMAGES) {
    return res.status(400).json({ error: `You can add up to ${MAX_IMAGES} photos.` });
  }
  const decoded = [];
  for (const item of rawImages) {
    const d = decodeImage(item);
    if (d.error) return res.status(400).json({ error: d.error });
    decoded.push(d);
  }

  const t = now();
  const info = db
    .prepare('INSERT INTO posts (user_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, title, content, t, t);
  const postId = Number(info.lastInsertRowid);
  if (tags && tags.length) replaceTags(postId, tags);
  const insertImg = db.prepare('INSERT INTO post_images (post_id, url, created_at) VALUES (?, ?, ?)');
  for (const d of decoded) insertImg.run(postId, saveImage(d.buf, d.ext), t);
  res.status(201).json({ post: getPost(postId, req.user.id) });
});

app.put('/api/posts/:id', auth(true), (req, res) => {
  const existing = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Post not found.' });
  if (existing.user_id !== req.user.id) return res.status(403).json({ error: 'You can only edit your own posts.' });

  const { title, content, error } = validatePost(req.body);
  if (error) return res.status(400).json({ error });

  // If "tags" is not sent, keep the current tags. An empty list removes all tags.
  const { tags, error: tagError } = parseTags(req.body?.tags);
  if (tagError) return res.status(400).json({ error: tagError });

  // If "images" is not sent, keep the current photos.
  // Each item can be { id } to keep an old photo, or a data URL to add a new photo.
  let plan = null;
  if (req.body?.images !== undefined) {
    if (!Array.isArray(req.body.images)) return res.status(400).json({ error: 'Invalid photos.' });
    if (req.body.images.length > MAX_IMAGES) {
      return res.status(400).json({ error: `You can add up to ${MAX_IMAGES} photos.` });
    }
    const current = imagesFor(existing.id);
    const keepIds = new Set();
    const add = [];
    for (const item of req.body.images) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const img = current.find((c) => c.id === Number(item.id));
        if (!img) return res.status(400).json({ error: 'Photo not found on this post.' });
        keepIds.add(img.id);
      } else {
        const d = decodeImage(item);
        if (d.error) return res.status(400).json({ error: d.error });
        add.push(d);
      }
    }
    plan = { remove: current.filter((c) => !keepIds.has(c.id)), add };
  }

  db.prepare('UPDATE posts SET title = ?, content = ?, updated_at = ? WHERE id = ?').run(
    title, content, now(), existing.id
  );
  if (tags !== null) replaceTags(existing.id, tags);
  if (plan) {
    const del = db.prepare('DELETE FROM post_images WHERE id = ?');
    for (const img of plan.remove) {
      del.run(img.id);
      removeImageFile(img.url);
    }
    const ins = db.prepare('INSERT INTO post_images (post_id, url, created_at) VALUES (?, ?, ?)');
    const t = now();
    for (const d of plan.add) ins.run(existing.id, saveImage(d.buf, d.ext), t);
  }
  res.json({ post: getPost(existing.id, req.user.id) });
});

// ---------- likes routes ----------
app.post('/api/posts/:id/like', auth(true), (req, res) => {
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)')
    .run(post.id, req.user.id, now());
  res.json({ liked: true, likeCount: likeCountFor(post.id) });
});

app.delete('/api/posts/:id/like', auth(true), (req, res) => {
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(post.id, req.user.id);
  res.json({ liked: false, likeCount: likeCountFor(post.id) });
});

app.delete('/api/posts/:id', auth(true), (req, res) => {
  const existing = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Post not found.' });
  if (existing.user_id !== req.user.id) return res.status(403).json({ error: 'You can only delete your own posts.' });

  const imgs = imagesFor(existing.id);
  db.prepare('DELETE FROM posts WHERE id = ?').run(existing.id);
  for (const img of imgs) removeImageFile(img.url);
  res.status(204).end();
});

// ---------- comments routes ----------
app.get('/api/posts/:id/comments', (req, res) => {
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const comments = db
    .prepare(commentSelect + ' WHERE c.post_id = ? ORDER BY c.created_at ASC, c.id ASC')
    .all(post.id);
  res.json({ comments });
});

app.post('/api/posts/:id/comments', auth(true), (req, res) => {
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (content.length < 1 || content.length > 2000) {
    return res.status(400).json({ error: 'Comment is required (1-2000 characters).' });
  }

  const info = db
    .prepare('INSERT INTO comments (post_id, user_id, content, created_at) VALUES (?, ?, ?, ?)')
    .run(post.id, req.user.id, content, now());
  const comment = db.prepare(commentSelect + ' WHERE c.id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ comment });
});

app.delete('/api/comments/:id', auth(true), (req, res) => {
  const row = db
    .prepare(
      `SELECT c.id, c.user_id, p.user_id AS post_user_id
       FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?`
    )
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Comment not found.' });
  if (row.user_id !== req.user.id && row.post_user_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only delete your own comments.' });
  }
  db.prepare('DELETE FROM comments WHERE id = ?').run(row.id);
  res.status(204).end();
});

// ---------- fallback and error handler ----------
// This server gives only the API. The frontend is a separate app in ../frontend.
app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request is too large. Use smaller photos.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Server error.' });
});

app.listen(PORT, () => {
  console.log(`Blog API is running at http://localhost:${PORT}`);
  console.log(`CORS origin allowed: ${CORS_ORIGIN}`);
});
