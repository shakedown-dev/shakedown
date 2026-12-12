import type { DatabaseSync } from 'node:sqlite';
import type { Notification, Post, Reply, User } from './db.js';

export type StoreError = 'invalidLogin' | 'notFound' | 'emptyReply';

export class Store {
  constructor(private readonly db: DatabaseSync) {}

  login(username: string, password: string): User | undefined {
    return this.db
      .prepare(
        'SELECT id, username, role, display_name FROM users WHERE username = ? AND password = ?',
      )
      .get(username, password) as User | undefined;
  }

  user(id: number): User | undefined {
    return this.db
      .prepare('SELECT id, username, role, display_name FROM users WHERE id = ?')
      .get(id) as User | undefined;
  }

  posts(): Post[] {
    return this.db
      .prepare('SELECT * FROM posts ORDER BY pinned DESC, id')
      .all() as unknown as Post[];
  }

  post(id: number): Post | undefined {
    return this.db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as Post | undefined;
  }

  /** Replies people can see (removed ones are hidden). */
  replies(postId: number): Array<Reply & { author: string }> {
    return this.db
      .prepare(
        'SELECT replies.*, users.display_name AS author FROM replies JOIN users ON users.id = replies.author_id WHERE post_id = ? AND removed = 0 ORDER BY replies.id',
      )
      .all(postId) as unknown as Array<Reply & { author: string }>;
  }

  reply(id: number): Reply | undefined {
    return this.db.prepare('SELECT * FROM replies WHERE id = ?').get(id) as Reply | undefined;
  }

  private notify(userId: number, text: string, ref: { post?: number; reply?: number }) {
    this.db
      .prepare('INSERT INTO notifications (user_id, text, post_id, reply_id) VALUES (?, ?, ?, ?)')
      .run(userId, text, ref.post ?? null, ref.reply ?? null);
  }

  private liked(userId: number, post: number | null, reply: number | null): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM likes WHERE user_id = ? AND post_id IS ? AND reply_id IS ?')
        .get(userId, post, reply),
    );
  }

  likePost(user: User, postId: number): { ok: true } | { error: StoreError } {
    const post = this.post(postId);
    if (!post) return { error: 'notFound' };
    if (this.liked(user.id, postId, null)) return { ok: true };
    this.db.prepare('INSERT INTO likes (user_id, post_id) VALUES (?, ?)').run(user.id, postId);
    this.db.prepare('UPDATE posts SET like_count = like_count + 1 WHERE id = ?').run(postId);
    this.notify(post.author_id, `${user.display_name} liked your post`, { post: postId });
    return { ok: true };
  }

  likeReply(user: User, replyId: number): { ok: true } | { error: StoreError } {
    const reply = this.reply(replyId);
    if (!reply) return { error: 'notFound' };
    if (this.liked(user.id, null, replyId)) return { ok: true };
    this.db.prepare('INSERT INTO likes (user_id, reply_id) VALUES (?, ?)').run(user.id, replyId);
    this.db.prepare('UPDATE replies SET like_count = like_count + 1 WHERE id = ?').run(replyId);
    // The thread counter includes likes on its replies.
    this.db.prepare('UPDATE posts SET like_count = like_count + 1 WHERE id = ?').run(reply.post_id);
    this.notify(reply.author_id, `${user.display_name} liked your reply`, { reply: replyId });
    return { ok: true };
  }

  addReply(user: User, postId: number, body: string): { ok: true } | { error: StoreError } {
    const post = this.post(postId);
    if (!post) return { error: 'notFound' };
    if (!body.trim()) return { error: 'emptyReply' };
    this.db
      .prepare('INSERT INTO replies (post_id, author_id, body) VALUES (?, ?, ?)')
      .run(postId, user.id, body.trim());
    this.notify(post.author_id, `${user.display_name} replied to your post`, { post: postId });
    return { ok: true };
  }

  /**
   * Hides a reply and takes everything about it out of the thread: its likes leave the thread
   * counter, and notifications about it are withdrawn.
   */
  removeReply(replyId: number): { ok: true } | { error: StoreError } {
    const reply = this.reply(replyId);
    if (!reply || reply.removed) return { error: 'notFound' };
    this.db.exec('BEGIN');
    try {
      this.db.prepare('UPDATE replies SET removed = 1, like_count = 0 WHERE id = ?').run(replyId);
      this.db
        .prepare('UPDATE posts SET like_count = like_count - ? WHERE id = ?')
        .run(reply.like_count, reply.post_id);
      this.db.prepare('DELETE FROM likes WHERE reply_id = ?').run(replyId);
      this.db.prepare('DELETE FROM notifications WHERE reply_id = ?').run(replyId);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return { ok: true };
  }

  pinPost(postId: number): boolean {
    return this.db.prepare('UPDATE posts SET pinned = 1 WHERE id = ?').run(postId).changes > 0;
  }

  notifications(user: User): Notification[] {
    return this.db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC')
      .all(user.id) as unknown as Notification[];
  }

  /** For invariants: each thread's stored counter next to the likes it should count. */
  threadCounts(): Array<{ id: number; likeCount: number; countedLikes: number }> {
    return this.db
      .prepare(
        `SELECT p.id, p.like_count AS likeCount,
          (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id)
          + (SELECT COUNT(*) FROM likes l JOIN replies r ON r.id = l.reply_id
             WHERE r.post_id = p.id AND r.removed = 0) AS countedLikes
        FROM posts p ORDER BY p.id`,
      )
      .all() as unknown as Array<{ id: number; likeCount: number; countedLikes: number }>;
  }

  /** For invariants: per reply, likes and notifications that still point at it. */
  replyCounts(): Array<{
    id: number;
    removed: boolean;
    likeCount: number;
    likes: number;
    notifications: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.removed, r.like_count AS likeCount,
          (SELECT COUNT(*) FROM likes l WHERE l.reply_id = r.id) AS likes,
          (SELECT COUNT(*) FROM notifications n WHERE n.reply_id = r.id) AS notifications
        FROM replies r ORDER BY r.id`,
      )
      .all() as unknown as Array<{
      id: number;
      removed: number;
      likeCount: number;
      likes: number;
      notifications: number;
    }>;
    return rows.map((r) => ({ ...r, removed: r.removed === 1 }));
  }
}
