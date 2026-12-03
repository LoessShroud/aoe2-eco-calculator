// Build a standalone HTML file by inlining the three development scripts.
// Usage: node build-single.js
const fs = require('fs');
const path = require('path');

const root = __dirname;
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const scripts = ['engine.js', 'timeline-engine.js', 'timeline-plan-ui.js'];

let html = read('index.html');
for (const file of scripts) {
  const tag = `<script src="${file}"></script>`;
  if (!html.includes(tag)) throw new Error(`index.html is missing ${tag}`);
  const source = read(file);
  if (source.includes('</script')) {
    throw new Error(`${file} contains </script> and cannot be inlined safely.`);
  }
  html = html.replace(tag, () => `<script>\n${source}\n</script>`);
}

const out = path.join(root, 'AoE2-经济调配计算器.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`Built ${path.basename(out)} (${Buffer.byteLength(html, 'utf8')} bytes)`);
