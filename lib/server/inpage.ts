// In-page scripts, kept as plain JS strings: bundlers/tsx can inject helpers (e.g. __name) into
// functions passed to page.evaluate, which then fail inside the page. Strings are immune.

/**
 * Consent / cookie CTA exclusion pattern (shared with EXTRACT_JS).
 * Matches explicit cookie/consent terms anywhere, or standalone consent button phrases (anchored),
 * so real product CTAs like "Start accepting payments" are never filtered out.
 */
export const CONSENT_CTA_RE = /\b(?:cookies?|consent(?:ement)?|gdpr|rgpd|axeptio|onetrust|didomi|cookiebot|param[eé]trer)\b|^(?:accept(?:\s+all|\s+and\s+(?:close|continue))?|reject(?:\s+all)?|decline(?:\s+all)?|allow(?:\s+all)?|only\s+necessary|necessary\s+only|essential\s+only|tout\s+accepter|tout\s+refuser|accepter(?:\s+et\s+(?:fermer|continuer))?|refuser(?:\s+et\s+continuer)?|continuer\s+sans\s+accepter|g[eé]rer\s+les\s+(?:pr[eé]f[eé]rences|cookies))$/i;

export function isConsentCtaText(rawText:string): boolean {
  const cleaned = rawText.replace(/^[\s.,!?:;×✕✓✔-]+|[\s.,!?:;×✕✓✔-]+$/g, '').replace(/\s+/g, ' ');
  return Boolean(cleaned) && CONSENT_CTA_RE.test(cleaned);
}

/** Dismiss cookie/consent banners. Returns a log line (or ''). Privacy-preserving choices first. */
export const DISMISS_COOKIES_JS = String.raw`(() => {
  const CONTAINER = /cookie|consent|gdpr|rgpd|cmp|onetrust|didomi|usercentrics|cookiebot|truste|privacy-banner|axeptio|tarteaucitron/i;
  const ORDER = [
    /reject all/i,
    /tout refuser/i,
    /continuer sans accepter/i,
    /\brefuser\b/i,
    /decline/i,
    /only necessary|necessary only|essential only/i,
    /accept all/i,
    /tout accepter/i,
    /accepter et fermer/i,
    /^\s*accept\s*$/i,
    /^\s*accepter\s*$/i,
    /accept/i,
    /agree/i,
    /got it/i,
  ];
  const containers = [...document.querySelectorAll('body *')].filter((el) => {
    const s = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + (el.getAttribute('aria-label') || '');
    return CONTAINER.test(s);
  });
  const buttons = [];
  for (const c of containers) for (const b of c.querySelectorAll('button, a, [role=button], input[type=button], input[type=submit]')) buttons.push(b);
  for (const re of ORDER) {
    const b = buttons.find((x) => re.test((x.innerText || x.value || '').trim()) && x.getBoundingClientRect().width > 0);
    if (b) { b.click(); return 'Dismissed cookie banner (clicked "' + (b.innerText || b.value || '').trim().slice(0, 30) + '")'; }
  }
  // No button: hide fixed/sticky overlays covering > 25% of the viewport.
  const vw = innerWidth, vh = innerHeight; let hidden = 0;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
    const r = el.getBoundingClientRect();
    const area = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    if (area > 0.25 * vw * vh && Number(cs.zIndex || 0) > 0) { el.style.setProperty('display', 'none', 'important'); hidden++; }
  }
  if (hidden) {
    document.documentElement.style.setProperty('overflow', 'auto', 'important');
    document.body.style.setProperty('overflow', 'auto', 'important');
    return 'Hid ' + hidden + ' overlay(s) covering more than 25% of the screen';
  }
  return '';
})()`;

export const BOT_CHECK_JS = String.raw`(() => {
  const t = (document.title || '') + ' ' + ((document.body && document.body.innerText) || '').slice(0, 2000);
  return /just a moment|verify you are human|verifying you are human|access denied|captcha|attention required|are you a robot|checking your browser|unusual traffic/i.test(t);
})()`;

/**
 * Extract roles/boxes/colours of the elements a first-impression review cares about.
 * Ids are a hash of a stable selector (id → data-* → nth-of-type path) so desktop and mobile agree.
 */
export const EXTRACT_JS = String.raw`(() => {
  const VW = innerWidth, VH = innerHeight, LIMIT_Y = VH * 2.2;
  // texts of the desktop CTA candidates, set by capture before the mobile pass (lower case)
  const WANT = Array.isArray(window.__eyelineWantCtas) ? window.__eyelineWantCtas : [];
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return 'e' + (h >>> 0).toString(36); };
  const uniq = (s) => { try { return document.querySelectorAll(s).length === 1; } catch (e) { return false; } };
  const selectorOf = (el) => {
    if (el.id && uniq('#' + CSS.escape(el.id))) return '#' + CSS.escape(el.id);
    for (const a of ['data-testid', 'data-test', 'data-qa', 'data-cy', 'data-id']) {
      const v = el.getAttribute(a);
      if (v) { const s = '[' + a + '="' + CSS.escape(v) + '"]'; if (uniq(s)) return s; }
    }
    const parts = []; let n = el;
    while (n && n.nodeType === 1 && n !== document.body && n !== document.documentElement) {
      if (n !== el && n.id && uniq('#' + CSS.escape(n.id))) { parts.unshift('#' + CSS.escape(n.id)); break; }
      const tag = n.tagName.toLowerCase(); let i = 1, s = n.previousElementSibling;
      while (s) { if (s.tagName === n.tagName) i++; s = s.previousElementSibling; }
      parts.unshift(tag + ':nth-of-type(' + i + ')');
      n = n.parentElement;
    }
    if (!parts.length || !parts[0].startsWith('#')) parts.unshift('body');
    return parts.join(' > ');
  };
  const isTransparent = (c) => !c || c === 'transparent' || /rgba\([^)]*,\s*0(\.0+)?\)$/.test(c);
  // Effective background: alpha-composite translucent layers up the ancestor chain until an opaque one.
  // null when no opaque ancestor exists (the visible colour comes from another layer → sample pixels).
  const rgba = (c) => { const m = (c || '').match(/[\d.]+/g); if (!m || m.length < 3) return null; return [+m[0], +m[1], +m[2], m.length > 3 ? +m[3] : 1]; };
  const effBgOrNull = (el) => {
    const layers = []; let n = el;
    while (n && n.nodeType === 1) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 0.999) break; }
      n = n.parentElement;
    }
    if (!layers.length || layers[layers.length - 1][3] < 0.999) return null;
    let [r, g, b] = layers.pop();
    while (layers.length) { const [lr, lg, lb, la] = layers.pop(); r = lr * la + r * (1 - la); g = lg * la + g * (1 - la); b = lb * la + b * (1 - la); }
    return 'rgb(' + Math.round(r) + ', ' + Math.round(g) + ', ' + Math.round(b) + ')';
  };
  const effBg = (el) => effBgOrNull(el) || 'rgb(255, 255, 255)';
  const text = (el) => ((el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('alt') || '') + '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)]; };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.top + scrollY > LIMIT_Y || r.bottom < 0 || r.left >= VW || r.right <= 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.05;
  };
  const inNav = (el) => !!el.closest('nav, header, [role=navigation], [role=banner]');
  const out = new Map();
  const add = (el, role, extra) => {
    if (!el || !shown(el)) return;
    const sel = selectorOf(el); const id = hash(sel);
    if (out.has(id)) return;
    const cs = getComputedStyle(el);
    const bgDom = effBgOrNull(el);
    out.set(id, Object.assign({ id, role, bbox: rectOf(el), selector: sel, text: text(el) || undefined, color: cs.color, bg: bgDom || 'rgb(255, 255, 255)', bgFromPixels: !bgDom, fontPx: Math.round(parseFloat(cs.fontSize) * 10) / 10 }, extra || {}));
  };

  // nav containers
  for (const n of document.querySelectorAll('nav, [role=navigation]')) add(n, 'nav');
  const header = document.querySelector('header, [role=banner]');
  if (header && !header.querySelector('nav, [role=navigation]')) add(header, 'nav');

  // logo
  const logo = [...document.querySelectorAll('header img, header svg, nav img, nav svg, header a, nav a, [class*=logo], [id*=logo]')]
    .find((el) => shown(el) && (/logo|brand/i.test((el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) + ' ' + el.id + ' ' + (el.getAttribute('alt') || '') + ' ' + (el.getAttribute('aria-label') || '')) || (el.tagName === 'A' && el.getAttribute('href') === '/' && el.querySelector('img, svg'))));
  if (logo) add(logo.tagName === 'A' ? logo : (logo.closest('a') || logo), 'logo');

  // headline: first visible h1, else the biggest text in the first screen outside nav
  const h1 = [...document.querySelectorAll('h1')].find(shown);
  let headline = h1;
  if (!headline) {
    let best = null, bestPx = 0;
    for (const el of document.querySelectorAll('h2, h3, p, div, span')) {
      if (!shown(el) || inNav(el) || el.children.length > 2) continue;
      const r = el.getBoundingClientRect(); if (r.top > VH) continue;
      const px = parseFloat(getComputedStyle(el).fontSize); const t = text(el);
      if (t.length >= 8 && px > bestPx) { best = el; bestPx = px; }
    }
    headline = best;
  }
  if (headline) add(headline, 'headline');

  // hero media first: interactive elements inside it are part of the picture, not CTAs
  const heroEls = [];
  for (const el of document.querySelectorAll('img, video, picture, svg, canvas, [style*="background-image"], section, div')) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.top > VH * 0.9 || r.width * r.height < 0.08 * VW * VH) continue;
    const tag = el.tagName;
    const media = ['IMG', 'VIDEO', 'PICTURE', 'CANVAS'].includes(tag) || (tag.toLowerCase() === 'svg' && !inNav(el));
    const bgImg = !media && /url\(/.test(getComputedStyle(el).backgroundImage) && el.querySelectorAll('h1, a, button').length === 0;
    if (media || bgImg) heroEls.push(el);
  }
  // Controls that are part of an illustration or product mockup are never CTAs: hidden from
  // assistive tech (aria-hidden / inert / presentation), inside a figure/picture/svg or hero media,
  // out of the tab order (tabindex=-1), widget parts (tabs, menu items, switches…), click-through
  // (pointer-events: none) or tiny text (scaled-down UI screenshots). linear.app's hero mockup hits
  // aria-hidden or role=tab + tabindex=-1 depending on its animation state.
  const WIDGET_ROLE = /^(tab|menuitem|menuitemradio|menuitemcheckbox|option|switch|checkbox|radio|treeitem|slider)$/;
  const decorative = (el) => {
    if (el.closest('[aria-hidden="true"], [inert], [role=presentation], [role=img], figure, picture, svg')) return true;
    if (el.getAttribute('tabindex') === '-1' || WIDGET_ROLE.test(el.getAttribute('role') || '')) return true;
    if (heroEls.some((h) => h !== el && h.contains(el))) return true;
    const cs = getComputedStyle(el);
    return cs.pointerEvents === 'none' || parseFloat(cs.fontSize) < 11;
  };

  // CTAs: button-like controls ranked by prominence; plain links in the first screen count too
  // (with a low score), so a page whose only action is an unstyled "Learn more" link still has a CTA
  const VERB = /start|get|try|sign ?up|join|buy|book|subscribe|request|demo|free|order|shop|create|download|contact|register|claim|begin|apply|see plans|choose/i;
  const CONSENT_TEXT = /\b(?:cookies?|consent(?:ement)?|gdpr|rgpd|axeptio|onetrust|didomi|cookiebot|param[eé]trer)\b|^(?:accept(?:\s+all|\s+and\s+(?:close|continue))?|reject(?:\s+all)?|decline(?:\s+all)?|allow(?:\s+all)?|only\s+necessary|necessary\s+only|essential\s+only|tout\s+accepter|tout\s+refuser|accepter(?:\s+et\s+(?:fermer|continuer))?|refuser(?:\s+et\s+continuer)?|continuer\s+sans\s+accepter|g[eé]rer\s+les\s+(?:pr[eé]f[eé]rences|cookies))$/i;
  const CONSENT_BOX = /cookie|consent|gdpr|rgpd|cmp|onetrust|didomi|usercentrics|cookiebot|truste|privacy-banner|axeptio|tarteaucitron/i;
  const CONSENT_ACTION = /\b(?:accept|reject|decline|allow|accepter|refuser|agree|got it)\b/i;
  const isConsentControl = (el, rawText) => {
    const cleaned = rawText.replace(/^[\s.,!?:;×✕✓✔-]+|[\s.,!?:;×✕✓✔-]+$/g, '').replace(/\s+/g, ' ');
    if (CONSENT_TEXT.test(cleaned)) return true;
    if (!CONSENT_ACTION.test(cleaned)) return false;
    let cur = el.parentElement;
    for (let depth = 0; cur && depth < 6; depth++, cur = cur.parentElement) {
      const sig = (cur.id || '') + ' ' + (typeof cur.className === 'string' ? cur.className : '') + ' ' + (cur.getAttribute('aria-label') || '');
      if (CONSENT_BOX.test(sig)) return true;
    }
    return false;
  };
  const lum = (c) => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return 1; const f = (v) => { v = v / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(+m[0]) + 0.7152 * f(+m[1]) + 0.0722 * f(+m[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const ctas = [];
  for (const el of document.querySelectorAll('a, button, [role=button], input[type=submit], input[type=button]')) {
    if (!shown(el) || decorative(el)) continue;
    const t = text(el); if (!t || t.length > 60 || isConsentControl(el, t)) continue;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (r.height > 120 || r.width > 600) continue; // cards and banners are not buttons
    const ownBg = effBg(el); const parentBg = el.parentElement ? effBg(el.parentElement) : 'rgb(255,255,255)';
    const filled = !isTransparent(cs.backgroundColor) && ratio(ownBg, parentBg) > 1.15;
    const bordered = parseFloat(cs.borderTopWidth) >= 1 && !isTransparent(cs.borderTopColor) && parseFloat(cs.paddingTop) >= 4;
    const isButton = el.tagName === 'BUTTON' || el.tagName === 'INPUT' || el.getAttribute('role') === 'button';
    const styled = filled || bordered || (isButton && parseFloat(cs.paddingTop) >= 4);
    // unstyled: a plain link/button in the first screen with short text (in the nav only if it reads
    // like an action). The mobile pass also keeps the desktop CTAs' texts just below the fold (M6).
    const wanted = WANT.includes(t.toLowerCase());
    const plain = !styled && (r.top + scrollY < VH || wanted) && t.length <= 40 && (el.tagName !== 'A' || el.hasAttribute('href')) && (!inNav(el) || VERB.test(t));
    if (!styled && !plain) continue;
    let score = r.width * r.height * (filled ? ratio(ownBg, parentBg) : styled ? 1.2 : 0.3);
    if (r.top + scrollY < VH) score *= 2;
    if (inNav(el)) score *= 0.35;
    if (VERB.test(t)) score *= 1.6;
    ctas.push({ el, score, filled });
  }
  ctas.sort((a, b) => b.score - a.score);
  const ctaIds = [];
  ctas.forEach((c, i) => {
    add(c.el, i === 0 ? 'cta_primary' : (c.filled && !inNav(c.el) && c.score > ctas[0].score * 0.6 ? 'cta_primary' : 'cta_secondary'));
    const id = hash(selectorOf(c.el)); if (out.has(id) && ctaIds.length < 6) ctaIds.push(id);
  });

  // subheadline: first text block right under the headline, smaller than it but bigger than body
  if (headline) {
    const hr = headline.getBoundingClientRect(); const hpx = parseFloat(getComputedStyle(headline).fontSize);
    const sub = [...document.querySelectorAll('h2, p, div, span')].find((el) => {
      if (!shown(el) || el === headline || headline.contains(el) || el.contains(headline)) return false;
      if (el.querySelector('p, h1, h2, h3, div, a, button')) return false;
      const r = el.getBoundingClientRect(); const px = parseFloat(getComputedStyle(el).fontSize);
      return r.top >= hr.bottom - 4 && r.top - hr.bottom < 160 && px < hpx && px >= 15 && text(el).length > 20;
    });
    if (sub) add(sub, 'subheadline');
  }

  // hero media: big images/video/svg/canvas, or big background images, in the first screen
  for (const el of heroEls) add(el, 'hero_media');

  // social proof: logo clouds (>= 3 small images in a row) and proof text (outermost match only)
  const proofNodes = [];
  for (const el of document.querySelectorAll('div, ul, section, p, span, figure, blockquote')) {
    if (!shown(el) || proofNodes.some((p) => p.contains(el))) continue;
    const r = el.getBoundingClientRect();
    const imgs = el.querySelectorAll(':scope > img, :scope > svg, :scope > * > img, :scope > * > svg, :scope > li img, :scope > li svg');
    if (imgs.length >= 3 && r.height < 220 && r.width > 200) {
      const hs = [...imgs].map((i) => i.getBoundingClientRect().height);
      if (Math.max(...hs) < 90) { add(el, 'social_proof'); proofNodes.push(el); continue; }
    }
    const t = text(el);
    if (t && t.length < 140 && el.children.length <= 3 && /trusted by|used by|loved by|as seen|featured in|customers|reviews|rated|★|⭐|testimonial|teams use|companies/i.test(t)) { add(el, 'social_proof'); proofNodes.push(el); }
  }

  // prices, forms, body text, badges
  for (const el of document.querySelectorAll('p, span, div, strong, b, h2, h3, h4')) {
    if (!shown(el) || el.children.length > 2) continue;
    const t = text(el); if (t.length < 40 && /[$€£¥]\s?\d|\d\s?[$€£¥]|\/mo\b|per month/i.test(t)) add(el, 'price');
  }
  for (const el of document.querySelectorAll('form')) add(el, 'form');
  // announcement / promo bars: full-width coloured strips at the very top
  for (const el of document.querySelectorAll('body > div, body > aside, body > section, header > div, [class*=announce], [class*=banner], [class*=promo]')) {
    if (!shown(el) || el.matches('header, nav, [role=banner]')) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.top + scrollY < 120 && r.width > 0.8 * VW && r.height < 72 && !isTransparent(cs.backgroundColor) && ratio(cs.backgroundColor, effBg(document.body)) > 1.3 && !el.querySelector('nav, h1')) add(el, 'other');
  }
  for (const el of document.querySelectorAll('p')) { if (!inNav(el) && text(el).length > 40) add(el, 'body_text'); }
  for (const el of document.querySelectorAll('span, div, a, small, em, mark, img')) {
    if (!shown(el) || inNav(el)) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (el.tagName === 'IMG' && r.width * r.height >= 2500) { add(el, 'other'); continue; }
    if (el.children.length === 0 && !isTransparent(cs.backgroundColor) && r.height < 72 && text(el).length > 1 && text(el).length < 40 && parseFloat(cs.borderTopLeftRadius) > 0) add(el, 'other');
  }

  const elements = [...out.values()].slice(0, 160);
  const palette = [];
  for (const c of ctas.slice(0, 3)) { if (c.filled) palette.push(effBg(c.el)); }
  if (headline) palette.push(getComputedStyle(headline).color);
  palette.push(effBg(document.body));
  const pageText = (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 6000);
  return { elements, ctaCandidates: ctaIds, palette, pageText, title: document.title };
})()`;

/** Re-measure element boxes by selector + guardrail (e) layout check. Arg: { selectors, ctaElId, headlineElId }. */
export const MEASURE_JS = String.raw`((arg) => {
  const boxes = {}, styles = {};
  const isT = (c) => !c || c === 'transparent' || /rgba\([^)]*,\s*0(\.0+)?\)$/.test(c);
  const effBg = (el) => { let n = el; while (n && n.nodeType === 1) { const c = getComputedStyle(n).backgroundColor; if (!isT(c)) return c; n = n.parentElement; } return 'rgb(255, 255, 255)'; };
  for (const [id, sel] of Object.entries(arg.selectors)) {
    let el = null; try { el = document.querySelector(sel); } catch (e) {}
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity || '1') < 0.05) { boxes[id] = null; continue; }
    boxes[id] = [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)];
    styles[id] = { color: cs.color, bg: effBg(el), fontPx: Math.round(parseFloat(cs.fontSize) * 10) / 10 };
  }
  const cta = boxes[arg.ctaElId], h = arg.headlineElId ? boxes[arg.headlineElId] : null;
  const ctaInViewport = !!cta && cta[0] >= 0 && cta[1] >= 0 && cta[0] + cta[2] <= innerWidth && cta[1] + cta[3] <= innerHeight;
  const overlapsHeadline = !!(cta && h) && Math.min(cta[0] + cta[2], h[0] + h[2]) - Math.max(cta[0], h[0]) > 1 && Math.min(cta[1] + cta[3], h[1] + h[3]) - Math.max(cta[1], h[1]) > 1;
  return { boxes, styles, ctaInViewport, overlapsHeadline };
})`;

/** Apply a variant (CSS + text changes), snapshotting originals into window.__eyelineSnap. */
export const APPLY_JS = String.raw`((arg) => {
  window.__eyelineSnap = window.__eyelineSnap || {};
  let tag = document.getElementById('eyeline-mut');
  if (!tag) { tag = document.createElement('style'); tag.id = 'eyeline-mut'; document.head.appendChild(tag); }
  tag.textContent = arg.css || '';
  const applied = [];
  for (const tc of arg.textChanges || []) {
    const sel = arg.selectors[tc.elId]; if (!sel) continue;
    let el = null; try { el = document.querySelector(sel); } catch (e) {}
    if (!el) continue;
    if (!(sel in window.__eyelineSnap)) window.__eyelineSnap[sel] = el.innerHTML;
    el.textContent = tc.to; applied.push(tc.elId);
  }
  return applied;
})`;

export const RESTORE_JS = String.raw`(() => {
  const snap = window.__eyelineSnap || {};
  for (const [sel, html] of Object.entries(snap)) { try { const el = document.querySelector(sel); if (el) el.innerHTML = html; } catch (e) {} }
  window.__eyelineSnap = {};
  const tag = document.getElementById('eyeline-mut'); if (tag) tag.textContent = '';
  return true;
})()`;
