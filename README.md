# Inkwell — Blog Platform

A full-stack blogging platform: write posts, add optional photos, tag them, like them, search, and talk in the comments.

The project has two separate apps in one repo:

- `backend/` — the REST API (Express + SQLite). It gives JSON only and stores the data.
- `frontend/` — the web page (HTML, CSS, JS). It runs on its own and calls the API.

Each app can run, deploy and change on its own.

## Features

- User registration and login with hashed passwords (scrypt) and token auth.
- Create, edit and delete your own blog posts.
- Markdown in posts: headings, bold, italic, lists, quotes, links and code blocks. The editor has Write and Preview tabs.
- Search posts by title, text, author or tag. Filter the home page with tag chips.
- Optional tags: add up to 5 tags to a post (1-20 letters, numbers, spaces or hyphens each).
- Optional photos: add up to 4 photos to a post (JPG, PNG, GIF or WebP, 2 MB each). The user can also publish a post without photos.
- Photo gallery in the post and a lightbox to view a photo larger. The first photo becomes the cover on the home page.
- Likes: logged-in users can like and unlike a post. Card and hero show the like count.
- Comments on posts. You can delete your own comments. A post author can delete any comment on their post.
- REST API with a SQLite database (`node:sqlite`).
- Responsive, warm editorial design with separate looks for reading, writing and login pages.

## Run

Requirements: Node.js 22.5 or newer (tested on Node 24).

Start the backend first. Use one terminal for the backend and one for the frontend.

**1. Backend (API) — http://localhost:3000**

```bash
cd backend
npm install
npm start
```

On first start the server creates `backend/blog.db` and `backend/uploads/`.

**2. Frontend (web page) — http://localhost:5500**

```bash
cd frontend
npm start
```

The frontend has no dependencies. `npm start` runs `serve.js`, a small static file server.

Open http://localhost:5500.

The frontend finds the backend through `frontend/config.js`:

```js
window.API_BASE = 'http://localhost:3000';
```

Change this value if the backend runs on another host or port. The backend allows calls from other origins (CORS). Set `CORS_ORIGIN` to your frontend URL to allow only that site.

## Environment variables (backend)

| Name          | Default                | Meaning                                   |
| ------------- | ---------------------- | ----------------------------------------- |
| `PORT`        | `3000`                 | HTTP port                                 |
| `DB_FILE`     | `./blog.db`            | SQLite database file path                 |
| `UPLOADS_DIR` | `./uploads`            | Folder for uploaded photos                |
| `JWT_SECRET`  | `dev-secret-change-me` | Secret for signing login tokens. Change it in production. |
| `CORS_ORIGIN` | `*`                    | Frontend address allowed to call the API, for example `http://localhost:5500` |

## Environment variables (frontend)

| Name   | Default | Meaning                |
| ------ | ------- | ---------------------- |
| `PORT` | `5500`  | Port of the static file server |

## REST API

All bodies are JSON. Send the token as `Authorization: Bearer <token>`.

### Auth

| Method | Path                  | Auth | Body                        | Success              |
| ------ | --------------------- | ---- | --------------------------- | -------------------- |
| POST   | `/api/auth/register`  | no   | `{username, email, password}` | 201 `{token, user}` |
| POST   | `/api/auth/login`     | no   | `{email, password}`         | 200 `{token, user}`  |
| GET    | `/api/auth/me`        | yes  | —                           | 200 `{user}`         |

### Posts

| Method | Path             | Auth | Body                                   | Success            |
| ------ | ---------------- | ---- | -------------------------------------- | ------------------ |
| GET    | `/api/posts`     | no   | —                                      | 200 `{posts}`      |
| GET    | `/api/posts/:id` | no   | —                                      | 200 `{post}`       |
| POST   | `/api/posts`     | yes  | `{title, content, tags?, images?}`      | 201 `{post}`       |
| PUT    | `/api/posts/:id` | owner | `{title, content, tags?, images?}`     | 200 `{post}`       |
| DELETE | `/api/posts/:id` | owner | —                                     | 204                |
| GET    | `/api/tags`      | no   | —                                      | 200 `{tags}`       |
| POST   | `/api/posts/:id/like`   | yes | —                              | 200 `{liked, likeCount}` |
| DELETE | `/api/posts/:id/like`   | yes | —                              | 200 `{liked, likeCount}` |

`GET /api/posts` also accepts two optional query values:
- `q`: search words. A post matches when its title, text, author or tags contain all the words.
- `tag`: show only posts with this exact tag, for example `/api/posts?tag=tech`.

A post object has `id, title, content, created_at, updated_at, authorId, author, commentCount, likeCount, likedByMe, tags, images`.
`tags` is a list of strings. `likedByMe` is true when the logged-in user liked the post (send the token to get it).
Each image is `{ id, url }`. The file is served from `/uploads/<name>`.

`GET /api/tags` returns all tags with post counts: `{ tags: [{ tag, count }] }`.

### Tags (optional)

In `POST /api/posts`, `tags` is an optional list like `["tech", "coding"]`. 0 to 5 tags.
- Each tag: 1-20 letters, numbers, spaces or hyphens. The server lowercases it and removes a leading `#`.
- Same tags in one post are merged. If `tags` is missing, the post has no tags.

In `PUT /api/posts/:id`, if `tags` is not sent, the current tags stay. Send `[]` to remove all tags.

### Photos (optional)

In `POST /api/posts`, `images` is an optional array of 0 to 4 data URLs like `data:image/png;base64,...`.
- Allowed types: JPG, PNG, GIF, WebP. The server checks the real file bytes.
- Max size: 2 MB per photo.
- If `images` is missing or empty, the post has no photos.

In `PUT /api/posts/:id`, `images` is optional too.
- If `images` is not sent, the current photos stay.
- Each item is either `{ id }` to keep an old photo, or a data URL to add a new photo.
- Photos that are not in the list are removed from the database and from `uploads/`.

When a post is deleted, its photo files are deleted from `uploads/` too.

### Comments

| Method | Path                      | Auth              | Body          | Success            |
| ------ | ------------------------- | ----------------- | ------------- | ------------------ |
| GET    | `/api/posts/:id/comments` | no                | —             | 200 `{comments}`   |
| POST   | `/api/posts/:id/comments` | yes               | `{content}`   | 201 `{comment}`    |
| DELETE | `/api/comments/:id`       | comment or post author | —        | 204                |

## Validation rules

- Username: 3-20 letters, numbers or underscores, unique (case-insensitive).
- Email: valid format, unique (case-insensitive).
- Password: 6-100 characters.
- Post title: 1-200 characters. Post content: 1-20000 characters.
- Comment: 1-2000 characters.
- Tags: 0-5 per post, 1-20 letters, numbers, spaces or hyphens each.
- Photos: 0-4 per post, JPG/PNG/GIF/WebP, max 2 MB each.

Errors return JSON `{ "error": "..." }` with status 400 (bad input), 401 (not logged in), 403 (not allowed), 404 (not found), 409 (duplicate) or 413 (request too large).

## Project structure

```
Blog-Platform/
  backend/            REST API only (Express + SQLite)
    server.js         CORS, API routes, photo files
    db.js             SQLite connection and tables (users, posts, comments, post_images, post_tags, post_likes)
    auth.js           Password hashing and token signing
    package.json      Backend dependencies (express) and scripts
    uploads/          Uploaded photos (created at runtime)
    blog.db           SQLite database (created at runtime)
  frontend/           Web page only (static files, no dependencies)
    index.html        Page shell
    styles.css        Theme and responsive layout
    app.js            Single-page app (router, views, API calls)
    config.js         Backend API address (window.API_BASE)
    serve.js          Small static file server for local use
    package.json      Frontend scripts
  render.yaml       Render Blueprint: backend (Node, disk) + frontend (static)
  README.md
```

## Deploy (Render)

The repo has a `render.yaml` blueprint. It creates both parts in one click:

- `blog-platform-api` — backend web service. Paid plan `0.5c-512mb` (about $7/month) with a 1 GB disk at `/data`. The database is `/data/blog.db`, photos are in `/data/uploads`, and `JWT_SECRET` is generated for you.
- `blog-platform-web` — frontend static site (free).

Steps:

1. The repo must be on GitHub (branch `main`).
2. Go to https://dashboard.render.com and sign in with GitHub.
3. Click **New → Blueprint**, pick the `BloggingPlatform` repo, then click **Apply**.
4. Wait until both services are live. Copy the backend URL (it ends with `.onrender.com`).
5. Open `frontend/config.js` on GitHub, click the pencil icon, and set:
   `window.API_BASE = 'https://YOUR-BACKEND-URL.onrender.com';`
   Commit the change. The static site deploys again by itself.
6. Open the frontend URL (it ends with `.onrender.com`) on any device.
7. Optional: in the backend service, open **Environment** and add `CORS_ORIGIN` = your frontend URL, so only your page can call the API.

The deployed site starts with an empty database. Your local `backend/blog.db` and `backend/uploads/` stay on your computer.
