import type { Notification, Post, Reply, User } from './db.js';

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );

function layout(title: string, body: string, user?: User, unread = 0): string {
  const nav = user
    ? `<nav data-testid="nav">
  <a href="/feed" data-testid="nav-feed">Feed</a>
  <a href="/notifications" data-testid="nav-notifications">Notifications <span data-testid="notification-count">${unread}</span></a>
  <span data-testid="current-user">${esc(user.display_name)} (${esc(user.role.replace('_', ' '))})</span>
  <form method="post" action="/logout"><button data-testid="logout">Log out</button></form>
</nav>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · Clay Studio</title>
<link rel="icon" href="data:,"><style>body{font:15px system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem}
nav{display:flex;gap:1rem;align-items:center;margin-bottom:1rem}nav form{margin-left:auto}
article,li.reply{border:1px solid #ddd;border-radius:8px;padding:.75rem;margin:.5rem 0;list-style:none}
.likes{color:#555}.pinned{background:#fde68a;border-radius:4px;padding:0 .3rem}</style></head>
<body><header><strong data-testid="page-name">Clay Studio</strong></header>${nav}<main data-testid="page">${body}</main></body></html>`;
}

export function loginPage(error?: string): string {
  return layout(
    'Log in',
    `<h1>Log in</h1>
${error ? '<p role="alert" data-testid="error-message">Wrong username or password.</p>' : ''}
<form method="post" action="/login" data-testid="login-form">
  <label>Username <input name="username" data-testid="login-username" required></label>
  <label>Password <input name="password" type="password" data-testid="login-password" required></label>
  <button data-testid="login-submit">Log in</button>
</form>`,
  );
}

export function feedPage(
  user: User,
  posts: Array<{ post: Post; author: string; replies: Array<Reply & { author: string }> }>,
  unread: number,
): string {
  const canModerate = user.role === 'moderator' || user.role === 'page_admin';
  const items = posts
    .map(({ post, author, replies }) => {
      const replyItems = replies
        .map(
          (r) => `<li class="reply" data-testid="reply-${r.id}">
  <strong>${esc(r.author)}</strong>: <span data-testid="reply-body-${r.id}">${esc(r.body)}</span>
  <span class="likes"><span data-testid="reply-likes-${r.id}">${r.like_count}</span> likes</span>
  <form method="post" action="/replies/${r.id}/like" style="display:inline"><button data-testid="like-reply-${r.id}">Like</button></form>
  ${canModerate ? `<form method="post" action="/replies/${r.id}/remove" style="display:inline"><button data-testid="remove-reply-${r.id}">Remove</button></form>` : ''}
</li>`,
        )
        .join('\n');
      return `<article data-testid="post-${post.id}">
  ${post.pinned ? `<span class="pinned" data-testid="pinned-${post.id}">Pinned</span>` : ''}
  <p><strong>${esc(author)}</strong>: <span data-testid="post-body-${post.id}">${esc(post.body)}</span></p>
  <p class="likes"><span data-testid="post-likes-${post.id}">${post.like_count}</span> likes in this thread</p>
  <form method="post" action="/posts/${post.id}/like" style="display:inline"><button data-testid="like-post-${post.id}">Like</button></form>
  ${user.role === 'page_admin' && !post.pinned ? `<form method="post" action="/posts/${post.id}/pin" style="display:inline"><button data-testid="pin-post-${post.id}">Pin</button></form>` : ''}
  <ul data-testid="replies-${post.id}">${replyItems}</ul>
  <form method="post" action="/posts/${post.id}/replies">
    <label>Reply <input name="body" data-testid="reply-input-${post.id}"></label>
    <button data-testid="reply-submit-${post.id}">Reply</button>
  </form>
</article>`;
    })
    .join('\n');
  return layout('Feed', `<h1>Feed</h1>${items}`, user, unread);
}

export function notificationsPage(user: User, items: Notification[]): string {
  const list = items.length
    ? items.map((n) => `<li data-testid="notification-${n.id}">${esc(n.text)}</li>`).join('\n')
    : '<p data-testid="no-notifications">Nothing new.</p>';
  return layout(
    'Notifications',
    `<h1>Notifications</h1><ul data-testid="notifications">${list}</ul>`,
    user,
    items.length,
  );
}

export function forbiddenPage(user: User): string {
  return layout(
    'Not allowed',
    '<h1>Not allowed</h1><p data-testid="forbidden">Your role cannot do that.</p>',
    user,
  );
}
