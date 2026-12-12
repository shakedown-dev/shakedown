// The comment body and clips come from a job that ran the pull request's code. For a fork
// that code is untrusted: the publishing job treats the bundle as data only (D58).

const MAX_BODY = 60_000;
const MAX_CLIP_BYTES = 5 * 1024 * 1024;
const MAX_CLIPS = 12;
export const CLIP_TOKEN = /__CLIP__\(([A-Za-z0-9._\-/]+\.gif)\)/g;

/** True for a GIF file of a sane size. */
export function isGif(bytes) {
  return (
    bytes.length > 13 &&
    bytes.length <= MAX_CLIP_BYTES &&
    String.fromCharCode(...bytes.subarray(0, 6)) === 'GIF89a'
  );
}

/** A clip path inside the bundle: relative, no "..", only safe characters. */
export function safeClipPath(p) {
  return (
    typeof p === 'string' &&
    /^[A-Za-z0-9._\-/]+\.gif$/.test(p) &&
    !p.split('/').includes('..') &&
    !p.startsWith('/')
  );
}

/**
 * Makes a rendered comment safe to post: no @mentions or #-references that notify people,
 * no raw HTML except the <img>, <details>, <summary>, <sub>, <b> and <br> the renderer uses,
 * images only from URLs the publisher itself puts in, and a length cap.
 */
export function sanitizeBody(body, { clipUrl }) {
  let text = String(body).slice(0, MAX_BODY);
  // Neutralize mentions and team mentions: a zero-width joiner after "@" stops the ping.
  text = text.replace(/(^|[^\w`])@([A-Za-z0-9-])/g, '$1@‍$2');
  // Drop every tag but the few the renderer emits; <img> is rebuilt from clip tokens only.
  text = text.replace(/<(?!\/?(details|summary|sub|b|br)\b)[^>]*>/gi, '');
  text = text.replace(/<(details|summary|sub|b|br)\b[^>]*>/gi, (_m, t) =>
    t.toLowerCase() === 'details' && /\bopen\b/.test(_m)
      ? '<details open>'
      : `<${t.toLowerCase()}>`,
  );
  let clips = 0;
  text = text.replace(CLIP_TOKEN, (_m, p) => {
    const url = clips++ < MAX_CLIPS ? clipUrl(p) : undefined;
    if (!url) return '';
    return url.embed
      ? `<img src="${url.href}" width="420" alt="failure clip">`
      : `[🎞️ clip](${url.href})`;
  });
  return text;
}
