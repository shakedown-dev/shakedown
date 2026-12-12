/**
 * Accessibility helpers shared by the tree script and the human-capture script (Recorder), so a
 * recorded target is named exactly the way the tree and the Runner see it. Browser code, kept as
 * a source string. Defines clean, hidden, roleOf, nameOf, INTERACTIVE and NAMED_BY_TEXT.
 */
export const A11Y_HELPERS = String.raw`const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const hidden = (el) => {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    // Options of a closed select have no layout box but are still choices a user can make.
    if (el.tagName === 'OPTION' || el.tagName === 'OPTGROUP') return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return true;
    return el.getClientRects().length === 0 && st.display !== 'contents';
  };

  const inputRole = (el) => {
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (t === 'hidden') return null;
    if (['submit', 'button', 'reset', 'image'].includes(t)) return 'button';
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (t === 'number') return 'spinbutton';
    if (t === 'range') return 'slider';
    if (t === 'search') return 'searchbox';
    return 'textbox';
  };

  const LANDMARK = { NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'contentinfo',
    ASIDE: 'complementary', FORM: 'form', DIALOG: 'dialog', TABLE: 'table', UL: 'list',
    OL: 'list', LI: 'listitem', TR: 'row', TD: 'cell', TH: 'columnheader' };

  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(/\s+/)[0];
    const tag = el.tagName;
    if (tag === 'A' && el.hasAttribute('href')) return 'link';
    if (tag === 'BUTTON') return 'button';
    if (tag === 'INPUT') return inputRole(el);
    if (tag === 'SELECT') return el.multiple ? 'listbox' : 'combobox';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'OPTION') return 'option';
    if (/^H[1-6]$/.test(tag)) return 'heading';
    if (tag === 'IMG') return el.getAttribute('alt') ? 'img' : null;
    return LANDMARK[tag] || null;
  };

  const INTERACTIVE = new Set(['link', 'button', 'textbox', 'searchbox', 'checkbox', 'radio',
    'combobox', 'listbox', 'spinbutton', 'slider', 'switch', 'tab', 'menuitem', 'option']);
  const NAMED_BY_TEXT = new Set(['link', 'button', 'heading', 'cell', 'columnheader',
    'listitem', 'tab', 'menuitem', 'option']);

  const nameOf = (el, role) => {
    const label = el.getAttribute('aria-label');
    if (label) return clean(label);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ');
      if (clean(t)) return clean(t);
    }
    if (el.labels && el.labels.length) {
      // A label that wraps its control also contains the control's own text (e.g. options).
      const text = [...el.labels].map((l) => {
        const copy = l.cloneNode(true);
        copy.querySelectorAll('input,select,textarea,button').forEach((c) => c.remove());
        return copy.textContent;
      });
      return clean(text.join(' '));
    }
    if (el.tagName === 'IMG') return clean(el.getAttribute('alt'));
    if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) return clean(el.value);
    if (NAMED_BY_TEXT.has(role)) return clean(el.innerText || el.textContent);
    return clean(el.getAttribute('title') || el.getAttribute('placeholder') || '');
  };

`;

/**
 * Builds the structured tree (UiNode) for a web page, inside the page. Kept as a source string
 * because this package compiles without DOM types; the code runs in the browser.
 *
 * What it keeps: interactive elements, elements with a data-testid, headings, landmarks, table
 * cells and short visible text. Hidden elements (display:none, visibility:hidden, aria-hidden,
 * zero-size) are dropped and layout wrappers are collapsed. Refs (e1, e2, ...) follow document
 * order, so the same page gives the same refs.
 */
export const WEB_TREE_SCRIPT = `(() => {
  const MAX_TEXT = 120;
  let n = 0;
  const cut = (s) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT - 1) + '…' : s);

  ${A11Y_HELPERS}
  const statesOf = (el, role) => {
    const s = [];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s.push('disabled');
    if (el.checked || el.getAttribute('aria-checked') === 'true') s.push('checked');
    if (el.selected || el.getAttribute('aria-selected') === 'true') s.push('selected');
    const exp = el.getAttribute('aria-expanded');
    if (exp) s.push(exp === 'true' ? 'expanded' : 'collapsed');
    if (el.required) s.push('required');
    if (el.getAttribute('aria-invalid') === 'true') s.push('invalid');
    if (document.activeElement === el && role) s.push('focused');
    return s;
  };

  const valueOf = (el) => {
    if (el.tagName === 'OPTION') return el.value !== clean(el.textContent) ? el.value : undefined;
    if (el.tagName === 'INPUT' && el.type === 'password') return el.value ? '••••' : '';
    if (el.tagName === 'SELECT') return clean(el.selectedOptions?.[0]?.textContent || el.value);
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return el.value;
    return undefined;
  };

  const boundsOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  };

  const walk = (el) => {
    if (hidden(el)) return [];
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg'].includes(el.tagName)) return [];
    const role = roleOf(el);
    const testid = el.getAttribute('data-testid') || undefined;
    const interactive = role ? INTERACTIVE.has(role) : false;
    const children = [];
    if (!interactive || role === 'listbox' || role === 'combobox') {
      for (const child of el.childNodes) {
        if (child.nodeType === 3) {
          const t = clean(child.textContent);
          if (t) children.push({ role: 'text', name: cut(t) });
        } else if (child.nodeType === 1) {
          children.push(...walk(child));
        }
      }
    }
    if (!role && !testid) return children;
    const node = { ref: '', role: role || 'generic' };
    let name = role ? nameOf(el, role) : '';
    // A plain wrapper with a test id is named by its text only when nothing inside carries it.
    const keptElements = children.filter((c) => c.role !== 'text');
    if (!name && testid && !role && keptElements.length === 0) name = clean(el.innerText || el.textContent);
    if (name) node.name = cut(name);
    if (testid) node.testid = testid;
    const value = valueOf(el);
    if (value !== undefined && value !== '') node.value = cut(value);
    const states = statesOf(el, role);
    if (states.length) node.states = states;
    if (interactive) node.interactive = true;
    node.bounds = boundsOf(el);
    // Text children that only repeat the name add nothing.
    const kept = children.filter((c) => !(c.role === 'text' && node.name && node.name.includes(c.name)));
    if (kept.length) node.children = kept;
    return [node];
  };

  const number = (node) => {
    node.ref = 'e' + ++n;
    for (const c of node.children || []) number(c);
    return node;
  };

  const root = { ref: '', role: 'document', name: clean(document.title), children: walk(document.body) };
  return number(root);
})()`;
