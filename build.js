const fs = require('fs');
const path = require('path');

const uiHtmlPath = path.join(__dirname, 'ui.html');
const uiCssPath = path.join(__dirname, 'ui.css');
const faviconPath = path.join(__dirname, 'favicon.svg');
const distPath = path.join(__dirname, 'dist');
const distUiHtmlPath = path.join(distPath, 'ui.html');
const distFaviconPath = path.join(distPath, 'favicon.svg');

if (!fs.existsSync(distPath)) {
  fs.mkdirSync(distPath);
}

const html = fs.readFileSync(uiHtmlPath, 'utf8');
const css = fs.readFileSync(uiCssPath, 'utf8');

const injectedHtml = html.replace(
  '<style>\n  /* Styles are injected from ui.css during build */\n</style>',
  `<style>\n${css}\n</style>`
);

fs.writeFileSync(distUiHtmlPath, injectedHtml);
if (fs.existsSync(faviconPath)) {
  fs.copyFileSync(faviconPath, distFaviconPath);
}
console.log('Build complete: dist/ui.html generated.');
