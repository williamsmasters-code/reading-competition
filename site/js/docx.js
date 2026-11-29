// Turns a Word .docx file into plain text IN THE BROWSER (nothing is sent anywhere except the
// text, by the Site Admin's upload). A .docx is a zip; the words are in word/document.xml.
// No libraries: zip entries are read by hand and inflated with the browser's DecompressionStream.
// Result: { title, text, words } where text has one blank line between paragraphs.
(function () {
  'use strict';
  const MC = window.MC;
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const bad = () => new Error('That file could not be read. Please pick the Word (.docx) file of the reading piece.');

  async function zipEntry(buf, want) {
    const v = new DataView(buf); const u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) { if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw bad();
    const count = v.getUint16(eocd + 10, true); let p = v.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw bad();
      const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
      const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      if (name === want) {
        if (v.getUint32(off, true) !== 0x04034b50) throw bad();
        const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
        const data = u8.slice(start, start + csize);
        if (method === 0) return dec.decode(data);
        if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open Word files. Please use an up-to-date Chrome, Edge, Safari or Firefox.');
        const out = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
        return dec.decode(out);
      }
      p += 46 + nlen + xlen + clen;
    }
    throw bad();
  }

  // Plain text of one <w:p>: runs, tabs and line breaks; skips deleted text and the
  // duplicate "fallback" copy Word keeps for text boxes.
  function paraText(pEl) {
    let s = '';
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType !== 1) continue;
        const ln = c.localName;
        if (ln === 'Fallback' || ln === 'delText' || ln === 'instrText' || (ln === 'p' && c.namespaceURI === W)) continue;
        if (c.namespaceURI === W && ln === 't') s += c.textContent;
        else if (c.namespaceURI === W && ln === 'tab') s += '\t';
        else if (c.namespaceURI === W && (ln === 'br' || ln === 'cr')) s += '\n';
        else walk(c);
      }
    };
    walk(pEl);
    return s.replace(/[ \t]+\n/g, '\n').trim();
  }

  const inFallback = (n) => { for (let x = n.parentNode; x && x.nodeType === 1; x = x.parentNode) if (x.localName === 'Fallback') return true; return false; };

  MC.docxToText = async function (file) {
    if (!file) throw bad();
    if (file.size > 10 * 1024 * 1024) throw new Error('That file is too big (more than 10 MB). Please pick the Word file of the reading piece.');
    if (!/\.docx$/i.test(file.name || '')) throw new Error('Please pick a Word file that ends in .docx. (Old .doc files: open in Word and "Save as" .docx first.)');
    const xml = await zipEntry(await file.arrayBuffer(), 'word/document.xml');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw bad();
    const body = doc.getElementsByTagNameNS(W, 'body')[0]; if (!body) throw bad();
    const paras = Array.from(body.getElementsByTagNameNS(W, 'p')).filter((p) => !inFallback(p))
      .map(paraText).filter((t) => t.length);
    const text = paras.join('\n\n');
    if (!text.trim()) throw new Error('That Word file has no text in it.');
    return { title: paras[0].replace(/\s+/g, ' ').slice(0, 200), text, words: text.split(/\s+/).filter(Boolean).length };
  };
})();
