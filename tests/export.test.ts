import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { generatePreviewSnippet } from '@/lib/export/bookmarklet';
import { generatePlaywrightSpec } from '@/lib/export/playwrightSpec';

describe('generatePlaywrightSpec', () => {
  const sample = {
    url: 'https://brewly.example.com/landing?ref="ad"',
    goal: 'Start a coffee subscription',
    ctaSelector: 'a[data-testid="cta-primary"]',
    ctaLabel: 'Start my subscription',
    cssPatch: 'a[data-testid="cta-primary"] {\n  background-color: #d13520 !important;\n  color: #ffffff !important;\n}',
    decisionHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
  };

  it('produces a valid self-contained eyeline-regression.spec.ts with WCAG 2.1 math, desktop/mobile checks, and hash', () => {
    const out = generatePlaywrightSpec(sample);
    expect(out.filename).toBe('eyeline-regression.spec.ts');
    expect(out.content).toContain("import { test, expect, type Page } from '@playwright/test';");
    expect(out.content).toContain(sample.decisionHash);
    expect(out.content).toContain('width: 1440, height: 900');
    expect(out.content).toContain('width: 390, height: 844');
    expect(out.content).toContain('boundingBox()');
    expect(out.content).toContain('0.04045');
    expect(out.content).toContain('0.2126');
    expect(out.content).toContain('0.7152');
    expect(out.content).toContain('0.0722');
    expect(out.content).toContain('12.92');

    // Verify the generated TypeScript parses and transpiles with zero syntax errors.
    const transpiled = ts.transpileModule(out.content, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      reportDiagnostics: true,
    });
    expect(transpiled.diagnostics ?? []).toEqual([]);
  });

  it('never imports @playwright/test or playwright-core in app source code (serverless bundle safety)', () => {
    const src = readFileSync(join('lib', 'export', 'playwrightSpec.ts'), 'utf8');
    const lines = src.split('\n');
    const codeOutsideTemplate = lines.slice(0, lines.findIndex((l) => l.includes('const content = `'))).join('\n');
    // Check actual import/require statements (ignoring explanatory comments)
    expect(codeOutsideTemplate).not.toMatch(/(?:^|\n)\s*import\b[^;]*(?:@playwright\/test|playwright-core)/);
    expect(codeOutsideTemplate).not.toMatch(/(?:import|require)\s*\(\s*['"](?:@playwright\/test|playwright-core)['"]\s*\)/);
  });
});

describe('generatePreviewSnippet', () => {
  it('generates syntactically valid console snippet and javascript: bookmarklet with safe escaping', () => {
    const css = '.cta { background: #d13520 !important; }\n/* </style> "quotes" `ticks` */';
    const label = 'Start "now" <script>alert(1)</script>';
    const { consoleSnippet, bookmarkletHref } = generatePreviewSnippet(css, label);

    expect(bookmarkletHref.startsWith('javascript:')).toBe(true);
    expect(bookmarkletHref).not.toMatch(/\s/);

    // Both snippets parse as valid JS without syntax errors
    expect(() => new Function(consoleSnippet)).not.toThrow();
    const decoded = decodeURIComponent(bookmarkletHref.slice('javascript:'.length));
    expect(() => new Function(decoded)).not.toThrow();

    // Never uses innerHTML (XSS-safe)
    expect(consoleSnippet).not.toContain('innerHTML');
    expect(decoded).not.toContain('innerHTML');
    expect(consoleSnippet).toContain('Patch: ON');
    expect(consoleSnippet).toContain('Patch: OFF');
  });

  it('mounts, toggles style.disabled ON/OFF, and cleans up on close in a DOM stub', () => {
    const { consoleSnippet } = generatePreviewSnippet('.cta { color: #fff !important; }', 'Try free');
    const nodes = new Map<string, Record<string, unknown>>();
    const makeEl = (tag:string) => {
      const listeners:Record<string, () => void> = {};
      const el:Record<string, unknown> = {
        tag,
        id: '',
        textContent: '',
        disabled: false,
        style: { cssText: '' },
        attrs: {} as Record<string, string>,
        children: [] as unknown[],
        setAttribute(k:string, v:string) { (this.attrs as Record<string, string>)[k] = v; },
        addEventListener(ev:string, fn:() => void) { listeners[ev] = fn; },
        click() { listeners.click?.(); },
        append(...kids:unknown[]) { (this.children as unknown[]).push(...kids); },
        remove() { if (this.id) nodes.delete(this.id as string); },
      };
      return el;
    };
    const fakeDocument = {
      head: { appendChild(el:Record<string, unknown>) { if (el.id) nodes.set(el.id as string, el); } },
      body: { appendChild(el:Record<string, unknown>) { if (el.id) nodes.set(el.id as string, el); } },
      createElement: (tag:string) => makeEl(tag),
      getElementById: (id:string) => nodes.get(id) ?? null,
    };

    const run = new Function('document', consoleSnippet);
    run(fakeDocument);

    const style = nodes.get('eyeline-preview-style')!;
    const bar = nodes.get('eyeline-preview-bar')!;
    expect(style).toBeTruthy();
    expect(bar).toBeTruthy();
    expect(style.textContent).toBe('.cta { color: #fff !important; }');
    expect(style.disabled).toBe(false);

    const [, toggleBtn, closeBtn] = bar.children as { textContent:string; click:() => void }[];
    expect(toggleBtn.textContent).toBe('Patch: ON');
    toggleBtn.click();
    expect(style.disabled).toBe(true);
    expect(toggleBtn.textContent).toBe('Patch: OFF');
    toggleBtn.click();
    expect(style.disabled).toBe(false);
    expect(toggleBtn.textContent).toBe('Patch: ON');

    closeBtn.click();
    expect(nodes.has('eyeline-preview-style')).toBe(false);
    expect(nodes.has('eyeline-preview-bar')).toBe(false);
  });
});
