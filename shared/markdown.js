/*
 * Small markdown renderer shared by the pad's docs panel (client/docs.md); the same subset as wspc-web's editor preview.
 * Blocks: ``` fenced code, # headings, --- / *** / ___ rules, > quotes (grouped, nested), | tables | (header row +
 * |---|:-:| alignment row), - / * / + and 1. lists (- [ ] / - [x] tasks), paragraphs (lines joined).
 * Inline: `code` (kept as it is), **bold** / __bold__, *italic*, ~~strike~~, [text](http… link).
 * sections() splits a document at its ## headings, for foldable guides.
 */
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function mdInline(s) {
    return String(s).split(/(`+[^`]*?`+)/).map((part, k) => {
      if (k % 2) return '<code>' + esc(part.replace(/^`+|`+$/g, '')) + '</code>'; // code spans: no formatting inside
      return esc(part).replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/__([^_]+?)__/g, '<b>$1</b>')
        .replace(/~~([^~]+?)~~/g, '<s>$1</s>').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<i>$2</i>')
        .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    }).join('');
  }
  const MD_RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/, MD_ROW = /^\s*\|.*\|\s*$/, MD_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const mdCells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
  function markdown(src) {
    const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n'), out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*```/.test(line)) { // fenced code
        const lang = line.trim().slice(3).trim(), body = [];
        for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i]);
        i++;
        out.push(`<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`);
        continue;
      }
      if (!line.trim()) { i++; continue; }
      const h = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (h) { out.push(`<h${h[1].length}>${mdInline(h[2])}</h${h[1].length}>`); i++; continue; }
      if (MD_RULE.test(line)) { out.push('<hr>'); i++; continue; }
      if (/^\s*>/.test(line)) { // a quote: the following > lines, rendered as markdown again
        const body = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
        out.push('<blockquote>' + markdown(body.join('\n')) + '</blockquote>');
        continue;
      }
      if (MD_ROW.test(line) && i + 1 < lines.length && MD_SEP.test(lines[i + 1])) { // a table
        const head = mdCells(line), align = mdCells(lines[i + 1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : '');
        const td = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${mdInline(c)}</${tag}>`;
        const rows = [];
        for (i += 2; i < lines.length && MD_ROW.test(lines[i]); i++) { const c = mdCells(lines[i]); rows.push('<tr>' + head.map((x, k) => td('td', c[k] || '', k)).join('') + '</tr>'); }
        out.push(`<table class="md-table"><thead><tr>${head.map((c, k) => td('th', c, k)).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`);
        continue;
      }
      const item = /^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/;
      if (item.test(line)) { // a list: bullets or numbers (the first item decides), tasks with [ ] / [x]
        const ordered = /^\s*\d/.test(line), start = ordered ? parseInt(line, 10) : 1, lis = [];
        for (; i < lines.length; i++) {
          const m = item.exec(lines[i]);
          if (m && /^\d/.test(m[1]) === ordered) { lis.push(m[2]); continue; }
          if (m) break; // the other kind of list starts
          if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && lis.length) { lis[lis.length - 1] += ' ' + lines[i].trim(); continue; } // continued item
          break;
        }
        const li = t => { const task = /^\[([ xX])\]\s+(.*)$/.exec(t); return task ? `<li class="task"><input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ${mdInline(task[2])}</li>` : `<li>${mdInline(t)}</li>`; };
        out.push(ordered ? `<ol${start !== 1 ? ` start="${start}"` : ''}>${lis.map(li).join('')}</ol>` : `<ul>${lis.map(li).join('')}</ul>`);
        continue;
      }
      const para = [];
      for (; i < lines.length && lines[i].trim() && !/^\s*(```|>|#{1,6}\s)/.test(lines[i]) && !MD_RULE.test(lines[i]) && !item.test(lines[i]) && !(MD_ROW.test(lines[i]) && MD_SEP.test(lines[i + 1] || '')); i++) para.push(mdInline(lines[i].trim()));
      if (!para.length) { para.push(mdInline(line.trim())); i++; } // always move on
      out.push('<p>' + para.join('<br>') + '</p>');
    }
    return out.join('\n');
  }

  /** Splits markdown at its "## " headings (outside fenced code): { intro, sections: [{ id, title, body }] }.
   *  id is the heading's first word, lower-cased ("## draw — 손으로 쓰기" -> "draw"). */
  function sections(src) {
    const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n'), out = { intro: [], sections: [] };
    let cur = null, fence = false;
    for (const line of lines) {
      if (/^\s*```/.test(line)) fence = !fence;
      const h = !fence && /^##\s+(.*?)\s*#*\s*$/.exec(line);
      if (h) { cur = { id: h[1].split(/[\s—·:]+/)[0].toLowerCase(), title: h[1], body: [] }; out.sections.push(cur); continue; }
      (cur ? cur.body : out.intro).push(line);
    }
    return { intro: out.intro.join('\n').trim(), sections: out.sections.map(s => Object.assign(s, { body: s.body.join('\n').trim() })) };
  }

  const api = { render: markdown, inline: mdInline, sections, esc };
  root.SBMarkdown = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
