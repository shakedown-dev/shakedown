import { A11Y_HELPERS, WEB_TREE_SCRIPT } from './tree.js';

/** The page-side binding the capture script reports through. */
export const CAPTURE_BINDING = '__recorderEvent';

/**
 * Human capture for the Recorder (S11, D49), injected into every document of a recording
 * session. Browser code, kept as a source string (this package compiles without DOM types).
 *
 * - Reports intent, not coordinates: click / fill / select on a target found by the Runner's
 *   priority (data-testid on the element or its nearest actionable ancestor, then a unique ARIA
 *   role + accessible name), with the accessibility info around it.
 * - Secret fields (password, one-time code, card fields, data-secret, names like "password"
 *   or "token") are reported with `secret: true` and no value: the value never leaves the page.
 * - A small toolbar in a closed-to-the-tree shadow root (aria-hidden, so the structured tree and
 *   Scripts never see it) has "Check this" (mark the next clicked element's value as expected)
 *   and "Stop". Alt+Shift+C marks the hovered element.
 */
export function captureScript(config: { title: string }): string {
  return String.raw`(() => {
  if (window.top !== window || window.__recorderInstalled) return;
  window.__recorderInstalled = true;
  const CONFIG = ${JSON.stringify(config)};
  ${A11Y_HELPERS}
  // The screen as it is right before an action: the result of the previous one. Taken in the
  // capture phase, before the app handles the event, so each step's effect is attributed exactly.
  const snapshot = () => { try { return ${WEB_TREE_SCRIPT}; } catch (e) { return undefined; } };
  const post = (ev, before) => {
    if (ev.kind !== 'open') ev.before = before || snapshot();
    try { window.${CAPTURE_BINDING} && window.${CAPTURE_BINDING}(ev); } catch (e) {}
  };
  // A text field reports on change, which only fires when it loses focus. Typing is kept as
  // pending and sent before anything else happens, so steps stay in the order the person acted.
  let pendingFill;
  let pendingBefore;
  const fillEvent = (el) => {
    const secret = isSecret(el);
    return { kind: 'fill', location: location.href, ...describe(el), ...(secret ? { secret: true } : { value: el.value }) };
  };
  const flush = () => {
    if (!pendingFill) return;
    const el = pendingFill;
    const before = pendingBefore;
    pendingFill = undefined;
    pendingBefore = undefined;
    post(fillEvent(el), before);
  };
  const send = (ev) => {
    flush();
    post(ev);
  };
  const isTextField = (el) =>
    el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'file'].includes(el.type));

  const SECRET_AUTOCOMPLETE = /password|one-time-code|cc-number|cc-csc|cc-exp/i;
  const SECRET_NAME = /pass(word|wd)?|secret|token|otp|cvv|cvc|card.?number|\bpin\b/i;
  const isSecret = (el) =>
    (el.tagName === 'INPUT' && el.type === 'password') ||
    SECRET_AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '') ||
    el.hasAttribute('data-secret') ||
    SECRET_NAME.test(el.getAttribute('name') || '') ||
    SECRET_NAME.test(el.id || '');

  const ACTIONABLE = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option],[data-testid]';

  let host;
  const inToolbar = (e) => !!host && e.composedPath().includes(host);

  const unique = (role, name) => {
    let n = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (hidden(el)) continue;
      const r = roleOf(el);
      if (r === role && nameOf(el, r) === name && ++n > 1) return false;
    }
    return n === 1;
  };

  const landmarkOf = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const r = roleOf(p);
      if (['form', 'dialog', 'navigation', 'main', 'banner', 'complementary', 'table', 'region'].includes(r)) {
        const n = nameOf(p, r) || p.getAttribute('data-testid') || '';
        return n ? r + ' "' + n.slice(0, 60) + '"' : r;
      }
    }
    return undefined;
  };

  const headingOf = (el) => {
    const all = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].filter((h) => !hidden(h));
    let last;
    for (const h of all) {
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(el)) last = h;
    }
    return last ? clean(last.innerText || last.textContent).slice(0, 80) : undefined;
  };

  /** Target by the Runner's priority, plus the accessibility info around the element. */
  const describe = (el) => {
    const role = roleOf(el) || undefined;
    const name = role ? nameOf(el, role) : '';
    const out = { context: {} };
    const testid = el.getAttribute('data-testid');
    if (testid) out.target = { testid };
    else if (role && name && unique(role, name)) out.target = { role, name };
    if (role) out.context.role = role;
    if (name) out.context.name = name.slice(0, 80);
    if (el.labels && el.labels.length) {
      // A label that wraps its control also holds the control's text (e.g. a select's options).
      const l = clean([...el.labels].map((x) => {
        const copy = x.cloneNode(true);
        copy.querySelectorAll('input,select,textarea,button').forEach((c) => c.remove());
        return copy.textContent;
      }).join(' '));
      if (l) out.context.label = l.slice(0, 80);
    }
    const lm = landmarkOf(el);
    if (lm) out.context.landmark = lm;
    const h = headingOf(el);
    if (h && h !== name) out.context.heading = h;
    return out;
  };

  const actionable = (node) => {
    const el = node instanceof Element ? node : node && node.parentElement;
    if (!el) return undefined;
    const a = el.closest(ACTIONABLE);
    if (!a) return undefined;
    // A wrapper with only a test id (no role) is the target only when nothing more specific is.
    return a;
  };

  // A value to mark: the element itself if it carries a test id or is a field, else the closest
  // ancestor with a test id.
  const markable = (node) => {
    const el = node instanceof Element ? node : node && node.parentElement;
    if (!el) return undefined;
    if (el.matches('input,select,textarea,[data-testid]')) return el;
    return el.closest('[data-testid]') || el;
  };

  let checkMode = false;
  let hovered;
  let checks = 0;
  const mark = (el) => {
    const d = describe(el);
    const field = el.matches('input,select,textarea');
    if (field && isSecret(el)) return; // never mark a secret
    const value = field
      ? (el.tagName === 'SELECT' ? clean(el.selectedOptions?.[0]?.textContent || el.value) : el.value)
      : clean(el.innerText || el.textContent);
    const property = field ? 'value' : value ? 'text' : 'visible';
    send({ kind: 'check', location: location.href, ...d, property, ...(property === 'visible' ? {} : { value }) });
    checks++;
    const prev = el.style.outline;
    el.style.outline = '3px solid #16a34a';
    setTimeout(() => { el.style.outline = prev; }, 700);
    render();
  };

  document.addEventListener('mouseover', (e) => { if (!inToolbar(e)) hovered = e.target; }, true);

  document.addEventListener('click', (e) => {
    if (inToolbar(e)) return;
    if (checkMode) {
      e.preventDefault();
      e.stopImmediatePropagation();
      checkMode = false;
      const el = markable(e.target);
      if (el) mark(el);
      return;
    }
    const el = actionable(e.target);
    if (!el) return;
    // Focusing a field is not an action; what is typed is reported on change.
    if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select,label')) return;
    lastClick = el;
    send({ kind: 'click', location: location.href, ...describe(el) });
  }, true);

  let lastClick;
  let focused;
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (el instanceof Element && !inToolbar(e) && isTextField(el) && el !== pendingFill)
      focused = { el, before: snapshot() };
  }, true);

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || inToolbar(e) || !isTextField(el)) return;
    if (pendingFill && pendingFill !== el) flush();
    // The screen before the person started typing here (the result of the previous step),
    // taken when the field got focus, before the first character changed anything.
    if (!pendingFill) pendingBefore = focused && focused.el === el ? focused.before : snapshot();
    pendingFill = el;
  }, true);

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || inToolbar(e)) return;
    if (el.tagName === 'SELECT') {
      send({ kind: 'select', location: location.href, ...describe(el), value: el.value });
    } else if (isTextField(el)) {
      if (pendingFill === el) flush();
    }
  }, true);
  window.addEventListener('pagehide', flush, true);

  // Enter in a field submits the form without a click: record the click it stands for.
  document.addEventListener('submit', (e) => {
    const btn = e.submitter || e.target.querySelector('button:not([type]),button[type=submit],input[type=submit]');
    if (btn && btn !== lastClick) send({ kind: 'click', location: location.href, ...describe(btn) });
    lastClick = undefined;
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && (e.key === 'C' || e.key === 'c' || e.code === 'KeyC')) {
      e.preventDefault();
      const el = markable(hovered);
      if (el) mark(el);
    }
  }, true);

  let checkBtn, count;
  const render = () => {
    if (!checkBtn) return;
    checkBtn.textContent = checkMode ? 'Click a value…' : 'Check this';
    checkBtn.style.background = checkMode ? '#16a34a' : '#fff';
    checkBtn.style.color = checkMode ? '#fff' : '#111';
    count.textContent = checks ? checks + ' checked' : '';
  };
  const toolbar = () => {
    if (host || !document.body) return;
    host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });
    const bar = document.createElement('div');
    bar.style.cssText = 'font:13px system-ui,sans-serif;display:flex;gap:6px;align-items:center;background:#111;color:#fff;padding:6px 8px;border-radius:8px;box-shadow:0 2px 8px #0004';
    const dot = document.createElement('span');
    dot.textContent = '● ' + CONFIG.title;
    dot.style.color = '#f87171';
    checkBtn = document.createElement('button');
    checkBtn.setAttribute('data-testid', 'recorder-check');
    checkBtn.title = 'Mark a value as expected (or hover it and press Alt+Shift+C)';
    const stop = document.createElement('button');
    stop.setAttribute('data-testid', 'recorder-stop');
    stop.textContent = 'Stop';
    for (const b of [checkBtn, stop]) b.style.cssText = 'font:inherit;border:0;border-radius:6px;padding:3px 8px;cursor:pointer;background:#fff;color:#111';
    count = document.createElement('span');
    checkBtn.addEventListener('click', (e) => { e.stopPropagation(); checkMode = !checkMode; render(); });
    stop.addEventListener('click', (e) => { e.stopPropagation(); send({ kind: 'stop', location: location.href }); });
    bar.append(dot, checkBtn, stop, count);
    root.append(bar);
    document.documentElement.append(host);
    render();
  };
  if (document.body) toolbar();
  else document.addEventListener('DOMContentLoaded', toolbar);
})()`;
}
