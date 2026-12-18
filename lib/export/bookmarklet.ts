// Live-page CSS preview toggle generator (DevTools console snippet + draggable bookmarklet).
// Uses safe DOM APIs (textContent only, never innerHTML) and idempotent element IDs.

export type PreviewSnippetExport = {
  consoleSnippet:string;
  bookmarkletHref:string;
};

/**
 * Generate a DevTools console snippet and a `javascript:` bookmarklet that mount a clean
 * floating ON/OFF toggle bar to preview `cssPatch` live on any webpage.
 */
export function generatePreviewSnippet(cssPatch:string, ctaLabel?:string): PreviewSnippetExport {
  const cleanLabel = (ctaLabel ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const patchJson = JSON.stringify(cssPatch ?? '');
  const labelJson = JSON.stringify(cleanLabel);

  const consoleSnippet = `(() => {
  const STYLE_ID = 'eyeline-preview-style';
  const BAR_ID = 'eyeline-preview-bar';
  const CSS_PATCH = ${patchJson};
  const CTA_LABEL = ${labelJson};

  const prevStyle = document.getElementById(STYLE_ID);
  if (prevStyle) prevStyle.remove();
  const prevBar = document.getElementById(BAR_ID);
  if (prevBar) prevBar.remove();

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS_PATCH;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = BAR_ID;
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'EYELINE CSS Preview Toggle');
  bar.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'z-index:2147483647',
    'display:flex',
    'align-items:center',
    'gap:10px',
    'padding:8px 12px',
    'border-radius:9999px',
    'background:#0f172a',
    'color:#f8fafc',
    'font:600 13px/1.2 ui-sans-serif,system-ui,-apple-system,sans-serif',
    'box-shadow:0 10px 30px rgba(0,0,0,0.35)',
    'border:1px solid rgba(255,255,255,0.16)',
  ].join(';');

  const title = document.createElement('span');
  title.textContent = CTA_LABEL ? 'EYELINE · ' + CTA_LABEL : 'EYELINE Preview';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  const sync = () => {
    const on = !style.disabled;
    toggle.textContent = on ? 'Patch: ON' : 'Patch: OFF';
    toggle.setAttribute('aria-pressed', String(on));
    toggle.style.cssText = [
      'cursor:pointer',
      'border:none',
      'border-radius:9999px',
      'padding:5px 12px',
      'font:700 12px/1 ui-sans-serif,system-ui,sans-serif',
      on ? 'background:#10b981;color:#052e16' : 'background:#334155;color:#e2e8f0',
    ].join(';');
  };
  toggle.addEventListener('click', () => {
    style.disabled = !style.disabled;
    sync();
  });
  sync();

  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Close EYELINE preview');
  close.style.cssText = 'cursor:pointer;border:none;background:transparent;color:#94a3b8;font:700 16px/1 sans-serif;padding:0 4px';
  close.addEventListener('click', () => {
    style.remove();
    bar.remove();
  });

  bar.append(title, toggle, close);
  document.body.appendChild(bar);
})();`;

  // Compact single-line IIFE for the bookmarklet href (no line comments, URL-encoded).
  const minified = [
    '(()=>{',
    `const sId="eyeline-preview-style",bId="eyeline-preview-bar",css=${patchJson},lbl=${labelJson};`,
    'document.getElementById(sId)?.remove();document.getElementById(bId)?.remove();',
    'const st=document.createElement("style");st.id=sId;st.textContent=css;document.head.appendChild(st);',
    'const b=document.createElement("div");b.id=bId;b.setAttribute("role","region");b.setAttribute("aria-label","EYELINE CSS Preview Toggle");',
    'b.style.cssText="position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:9999px;background:#0f172a;color:#f8fafc;font:600 13px/1.2 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.16)";',
    'const t=document.createElement("span");t.textContent=lbl?"EYELINE · "+lbl:"EYELINE Preview";',
    'const btn=document.createElement("button");btn.type="button";',
    'const u=()=>{const on=!st.disabled;btn.textContent=on?"Patch: ON":"Patch: OFF";btn.setAttribute("aria-pressed",String(on));btn.style.cssText="cursor:pointer;border:none;border-radius:9999px;padding:5px 12px;font:700 12px/1 system-ui,sans-serif;"+(on?"background:#10b981;color:#052e16":"background:#334155;color:#e2e8f0");};',
    'btn.onclick=()=>{st.disabled=!st.disabled;u();};u();',
    'const x=document.createElement("button");x.type="button";x.textContent="\\u00d7";x.setAttribute("aria-label","Close EYELINE preview");x.style.cssText="cursor:pointer;border:none;background:transparent;color:#94a3b8;font:700 16px/1 sans-serif;padding:0 4px";',
    'x.onclick=()=>{st.remove();b.remove();};',
    'b.append(t,btn,x);document.body.appendChild(b);',
    '})();',
  ].join('');

  return {
    consoleSnippet,
    bookmarkletHref: `javascript:${encodeURIComponent(minified)}`,
  };
}
