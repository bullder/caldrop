/**
 * Visual theme shared by the React home page and the server-rendered HTML
 * pages. Colors, radii and type follow the Astralis palette (warm paper
 * background, ink text, glass cards); Inter stands in for Basier Square.
 */

export const FONT_LINK =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap";

export const THEME_CSS = `
:root {
  --ink: #2b2d34;
  --ink-heading: #2b2d34eb;
  --ink-secondary: #2b2d34db;
  --ink-tertiary: #2b2d348c;
  --border: #2b2d3438;
  --border-soft: #2b2d3429;
  --split: #2b2d341a;
  --fill: #2b2d340a;
  --fill-strong: #2b2d3414;
  --primary: #2b2e35;
  --on-primary: #ffffff;
  --bg-layout: #f0eded;
  --bg-card: #ffffffb3;
  --bg-chrome: #fafafa54;
  --accent-warm: #9a5530;
  --success: #4a7340;
  --success-bg: #748f5e1f;
  --error: #b23e36;
  --error-bg: #ce50471a;
  --warning: #a7820c;
  --warning-bg: #d8aa321f;
  --shadow: 0 0 2px #2b2d340a, 0 2px 8px #2b2d340f;
  --font: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  --font-code: "JetBrains Mono", "SFMono-Regular", Consolas, Menlo, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ink: #e8e5dc;
    --ink-heading: #e8e5dced;
    --ink-secondary: #e8e5dccc;
    --ink-tertiary: #e8e5dc8c;
    --border: #e8e5dc3d;
    --border-soft: #e8e5dc2b;
    --split: #e8e5dc1a;
    --fill: #e8e5dc0d;
    --fill-strong: #e8e5dc14;
    --primary: #e8e5dc;
    --on-primary: #22252c;
    --bg-layout: #13151a;
    --bg-card: #22252ccc;
    --bg-chrome: #22252c99;
    --accent-warm: #d08a5f;
    --success: #9bb886;
    --error: #e07a72;
    --warning: #d8aa32;
    --shadow: 0 0 2px #0000004d, 0 2px 8px #00000033;
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg-layout);
  color: var(--ink);
  font-family: var(--font);
  font-size: 14px;
  line-height: 1.45;
}
a { color: var(--ink); text-decoration-color: var(--border); text-underline-offset: 3px; }
a:hover { text-decoration-color: var(--ink); }
code, .mono { font-family: var(--font-code); font-size: 12.5px; }
code { background: var(--fill-strong); padding: 1px 6px; border-radius: 4px; }
h1, h2, h3 { color: var(--ink-heading); margin: 0; }
h1 { font-size: 24px; line-height: 1.2; font-weight: 600; }
h2 { font-size: 16px; line-height: 1.3; font-weight: 600; margin-bottom: 12px; }
p { margin: 0 0 12px; }
.topbar {
  position: sticky; top: 0; z-index: 1;
  display: flex; align-items: center; gap: 24px;
  padding: 12px 32px;
  background: var(--bg-chrome);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--split);
}
.brand { display: flex; align-items: center; gap: 10px; font-weight: 600; text-decoration: none; }
.brand-mark {
  width: 24px; height: 24px; border-radius: 6px;
  background: var(--primary); color: var(--on-primary);
  display: grid; place-items: center; font-size: 12px; font-weight: 600;
}
.nav { display: flex; gap: 4px; }
.nav a {
  text-decoration: none; color: var(--ink-secondary);
  padding: 6px 10px; border-radius: 8px;
}
.nav a:hover { background: var(--fill-strong); color: var(--ink); }
.page { max-width: 1120px; margin: 0 auto; padding: 32px; }
.page.wide { max-width: none; }
.header { margin-bottom: 24px; }
.header p { color: var(--ink-tertiary); margin-top: 6px; }
.grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }
.card {
  background: var(--bg-card);
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  box-shadow: var(--shadow);
  padding: 20px;
  margin-bottom: 16px;
  overflow-x: auto;
}
.grid > .card { margin-bottom: 0; }
.muted { color: var(--ink-tertiary); }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--split); vertical-align: top; }
th { color: var(--ink-tertiary); font-weight: 500; font-size: 12px; background: var(--fill); }
th:first-child { border-top-left-radius: 8px; }
th:last-child { border-top-right-radius: 8px; }
tbody tr:hover { background: var(--fill); }
.tag {
  display: inline-block; padding: 1px 8px; border-radius: 999px;
  font-size: 12px; font-weight: 500; line-height: 20px;
  background: var(--fill-strong); color: var(--ink-secondary);
}
.tag.get { color: var(--success); background: var(--success-bg); }
.tag.post { color: var(--accent-warm); background: #9a55301a; }
.yes, .tag.ok { color: var(--success); }
.tag.ok { background: var(--success-bg); }
.no, .tag.bad { color: var(--error); }
.tag.bad { background: var(--error-bg); }
.tag.warn { color: var(--warning); background: var(--warning-bg); }
input, select {
  font: inherit; color: var(--ink);
  background: var(--bg-card);
  border: 1px solid var(--border); border-radius: 8px;
  padding: 6px 10px; min-width: 0;
}
input:focus, select:focus { outline: 2px solid var(--border); outline-offset: 1px; }
button {
  font: inherit; font-weight: 600; cursor: pointer;
  border-radius: 8px; padding: 6px 14px;
  border: 1px solid var(--primary); background: var(--primary); color: var(--on-primary);
}
button.secondary { background: transparent; color: var(--ink); border-color: var(--border); }
button:disabled { opacity: .5; cursor: default; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.stats { display: flex; gap: 24px; flex-wrap: wrap; margin: 8px 0 16px; }
.stat .label { font-size: 12px; color: var(--ink-tertiary); }
.stat .value { font-size: 20px; font-weight: 600; }
.bar { height: 6px; border-radius: 999px; background: var(--fill-strong); overflow: hidden; min-width: 80px; }
.bar > span { display: block; height: 100%; background: var(--success); }
pre { font-family: var(--font-code); font-size: 12.5px; background: var(--fill); border-radius: 8px; padding: 12px; overflow-x: auto; margin: 0; }
`;

const NAV = [
  ["/", "Overview"],
  ["/preview", "Personas"],
  ["/records", "Records"],
] as const;

export function topbarHtml(): string {
  const links = NAV.map(([href, label]) => `<a href='${href}'>${label}</a>`).join("");
  return (
    "<header class='topbar'><a class='brand' href='/'><span class='brand-mark'>D</span>" +
    `DROP emulator</a><nav class='nav'>${links}</nav></header>`
  );
}

/** Full HTML document in the shared theme. `title` must already be escaped. */
export function htmlPage(title: string, body: string, opts: { wide?: boolean } = {}): string {
  return (
    "<!doctype html><html lang='en'><head><meta charset='utf-8'>" +
    "<meta name='viewport' content='width=device-width, initial-scale=1'>" +
    `<title>${title} · DROP emulator</title>` +
    `<link rel='stylesheet' href='${FONT_LINK}'><style>${THEME_CSS}</style></head><body>` +
    topbarHtml() +
    `<main class='page${opts.wide ? " wide" : ""}'>${body}</main></body></html>`
  );
}

export const NAV_LINKS = NAV;
