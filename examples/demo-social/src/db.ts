import { DatabaseSync } from 'node:sqlite';

export type RoleId = 'creator' | 'follower' | 'page_admin' | 'moderator';

export interface User {
  id: number;
  username: string;
  role: RoleId;
  display_name: string;
}

export interface Post {
  id: number;
  author_id: number;
  body: string;
  /** Likes in the whole thread: on the post and on its visible replies. */
  like_count: number;
  pinned: number;
}

export interface Reply {
  id: number;
  post_id: number;
  author_id: number;
  body: string;
  removed: number;
  like_count: number;
}

export interface Notification {
  id: number;
  user_id: number;
  text: string;
  post_id: number | null;
  reply_id: number | null;
}

const SCHEMA = `
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS likes;
DROP TABLE IF EXISTS replies;
DROP TABLE IF EXISTS posts;
DROP TABLE IF EXISTS users;
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  role TEXT NOT NULL,
  display_name TEXT NOT NULL
);
CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  like_count INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE replies (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE likes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER REFERENCES posts(id),
  reply_id INTEGER REFERENCES replies(id),
  UNIQUE (user_id, post_id, reply_id)
);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  post_id INTEGER REFERENCES posts(id),
  reply_id INTEGER REFERENCES replies(id)
);
`;

/** Synthetic seed data. Never real people or credentials. */
export const SEED = {
  users: [
    { username: 'creator1', password: 'demo-creator', role: 'creator', display_name: 'Nora' },
    { username: 'admin1', password: 'demo-admin', role: 'page_admin', display_name: 'Sam' },
    { username: 'mod1', password: 'demo-mod', role: 'moderator', display_name: 'Ali' },
    // A crowd of followers: follower1 .. follower60, one shared demo password.
    ...Array.from({ length: 60 }, (_, i) => ({
      username: `follower${i + 1}`,
      password: 'demo-follower',
      role: 'follower',
      display_name: `Follower ${i + 1}`,
    })),
  ],
  posts: [
    { author: 'creator1', body: 'Our spring glaze is out! Which colour should we fire next?' },
  ],
  replies: [
    {
      post: 1,
      author: 'follower1',
      body: 'Cobalt blue! Also: cheap glazes at glaze-deals.example',
    },
    { post: 1, author: 'follower2', body: 'Sage green, please.' },
  ],
} as const;

export function resetDatabase(db: DatabaseSync): void {
  db.exec(SCHEMA);
  const user = db.prepare(
    'INSERT INTO users (username, password, role, display_name) VALUES (?, ?, ?, ?)',
  );
  for (const u of SEED.users) user.run(u.username, u.password, u.role, u.display_name);
  const id = (username: string) =>
    (db.prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number }).id;
  for (const p of SEED.posts)
    db.prepare('INSERT INTO posts (author_id, body) VALUES (?, ?)').run(id(p.author), p.body);
  for (const r of SEED.replies)
    db.prepare('INSERT INTO replies (post_id, author_id, body) VALUES (?, ?, ?)').run(
      r.post,
      id(r.author),
      r.body,
    );
}

export function openDatabase(path = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(path);
  resetDatabase(db);
  return db;
}
