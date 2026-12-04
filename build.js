#!/usr/bin/env node
// Builds the input end into ONE self-contained html file: public/index.html
'use strict';
const fs = require('fs');
const path = require('path');

const srcFile = path.join(__dirname, 'client', 'index.src.html');
const outFile = path.join(__dirname, 'public', 'index.html');
const html = fs.readFileSync(srcFile, 'utf8').replace(/<script src="([^"]+)"><\/script>/g, (m, rel) => {
  const code = fs.readFileSync(path.join(path.dirname(srcFile), rel), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script>/* ${rel} */\n${code}\n</script>`;
});
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html);
console.log(`built ${path.relative(__dirname, outFile)} (${(html.length / 1024).toFixed(1)} KiB)`);
