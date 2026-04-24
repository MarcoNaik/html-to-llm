/*
 High-level: Extract visible content from the page and convert it into Markdown-like, LLM-friendly text.
 The conversion preserves structure (headings, lists, links, code blocks, images, tables) and removes noise.
*/

(function() {
  function getDocumentMetadata() {
    const url = location.href;
    const title = document.title?.trim() || '';

    // Try to find a publish/update date via common meta tags
    const metaDateSelectors = [
      'meta[property="article:published_time"]',
      'meta[name="article:published_time"]',
      'meta[property="og:updated_time"]',
      'meta[name="og:updated_time"]',
      'meta[name="date"]',
      'meta[itemprop="datePublished"]',
      'time[datetime]'
    ];

    let publishedAt = '';
    for (const sel of metaDateSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        publishedAt = el.getAttribute('content') || el.getAttribute('datetime') || '';
        if (publishedAt) break;
      }
    }

    return { url, title, publishedAt };
  }

  function isElementLikelyNonContent(element) {
    const tag = element.tagName.toLowerCase();
    if (['nav', 'footer', 'header', 'aside', 'script', 'style', 'noscript', 'template'].includes(tag)) return true;
    const role = element.getAttribute('role');
    if (role && ['navigation', 'banner', 'complementary', 'contentinfo'].includes(role)) return true;
    if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return true;
    // Heuristic: very short elements with lots of links are likely nav bars
    if ((tag === 'div' || tag === 'ul') && element.querySelectorAll('a').length > 10) return true;
    return false;
  }

  function isElementVisible(element) {
    if (!(element instanceof Element)) return true;
    const style = window.getComputedStyle(element);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      // Some meaningful elements (like icons) may be 0x0, but for text we can skip
      // We'll allow if it contains <img> with alt or text nodes
      const hasContent = element.querySelector('img[alt], picture, svg, canvas') || element.textContent.trim().length > 0;
      if (!hasContent) return false;
    }
    return true;
  }

  function normalizeWhitespace(text) {
    return text.replace(/\u00A0/g, ' ') // non-breaking space
               .replace(/[\t\f\v]+/g, ' ')
               .replace(/\s+/g, ' ')
               .trim();
  }

  function escapeMarkdown(text) {
    // Escape characters that have meaning in Markdown when used inline
    return text.replace(/[\\`*_{}\[\]()#+\-.!|>]/g, match => `\\${match}`);
  }

  function linesFromText(text) {
    return text.split(/\r?\n/).map(line => line.trim());
  }

  function codeFence(languageHint, code) {
    const lang = languageHint || '';
    return '```' + lang + '\n' + code.replace(/\n$/, '') + '\n```\n\n';
  }

  function detectLanguageFromClassName(className) {
    if (!className) return '';
    const match = className.match(/language-([A-Za-z0-9+#]+)/);
    return match ? match[1] : '';
  }

  function convertLinkText(text, href) {
    if (!href || href.startsWith('javascript:') || href.startsWith('mailto:')) return text;
    // If text equals href (or host+path), just show the URL as-is
    const normalizedText = text.trim();
    if (normalizedText && (href === normalizedText)) return `<${href}>`;
    return `[${text}](${href})`;
  }

  function convertImageToMarkdown(img) {
    const alt = img.getAttribute('alt') || '';
    const src = img.getAttribute('src') || '';
    if (!src) return '';
    return `![${escapeMarkdown(alt)}](${src})`;
  }

  function convertTableToMarkdown(table) {
    const rows = Array.from(table.querySelectorAll('tr'));
    if (rows.length === 0) return '';

    const toCells = (row, selector) => Array.from(row.querySelectorAll(selector)).map(td => normalizeWhitespace(td.textContent || ''));

    // Try head
    let headerCells = [];
    const theadRow = table.querySelector('thead tr') || rows[0];
    headerCells = toCells(theadRow, 'th,td');
    const bodyRows = rows.slice(theadRow === rows[0] ? 1 : 0);

    const header = '| ' + headerCells.join(' | ') + ' |';
    const sep = '| ' + headerCells.map(() => '---').join(' | ') + ' |';
    const body = bodyRows.map(r => {
      const cells = toCells(r, 'td,th');
      return '| ' + cells.join(' | ') + ' |';
    });
    return [header, sep, ...body].join('\n') + '\n\n';
  }

  function chooseContentRoot(documentRoot) {
    const preferred = documentRoot.querySelector('main, article');
    return preferred || documentRoot.body || documentRoot.documentElement;
  }

  function nodeToMarkdown(node, context) {
    const { listNesting = 0, inLink = false, inCode = false } = context || {};

    if (node.nodeType === Node.TEXT_NODE) {
      const text = normalizeWhitespace(node.nodeValue || '');
      if (!text) return '';
      return inCode ? text : escapeMarkdown(text);
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node;
    if (!isElementVisible(el)) return '';
    if (isElementLikelyNonContent(el)) return '';

    const tag = el.tagName.toLowerCase();

    // Skip certain elements entirely
    if (['script', 'style', 'noscript', 'template'].includes(tag)) return '';

    // Handle blocks
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = Array.from(el.childNodes).map(child => nodeToMarkdown(child, { listNesting, inLink: false, inCode: false })).join('').trim();
      if (!text) return '';
      return `${'#'.repeat(level)} ${text}\n\n`;
    }

    if (tag === 'p') {
      const content = Array.from(el.childNodes).map(child => nodeToMarkdown(child, { listNesting, inLink: false, inCode: false })).join('').trim();
      if (!content) return '';
      return content + '\n\n';
    }

    if (tag === 'br') return '\n';

    if (tag === 'hr') return '\n---\n\n';

    if (tag === 'blockquote') {
      const lines = linesFromText(Array.from(el.childNodes).map(child => nodeToMarkdown(child, { listNesting, inLink: false, inCode: false })).join(''));
      const quoted = lines.map(l => (l ? `> ${l}` : '>')).join('\n');
      return quoted + '\n\n';
    }

    if (tag === 'pre') {
      const lang = detectLanguageFromClassName(el.className);
      const code = el.textContent || '';
      const cleaned = code.replace(/\s+$/, '');
      if (!cleaned) return '';
      return codeFence(lang, cleaned);
    }

    if (tag === 'code') {
      // Inline code if not inside a <pre>
      if (el.parentElement && el.parentElement.tagName.toLowerCase() === 'pre') return '';
      const text = el.textContent || '';
      if (!text.trim()) return '';
      return '`' + text.replace(/`/g, '\\`') + '`';
    }

    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.children).filter(c => c.tagName && c.tagName.toLowerCase() === 'li');
      const lines = items.map((li, index) => {
        const bullet = tag === 'ol' ? `${index + 1}. ` : '- ';
        const content = Array.from(li.childNodes).map(child => nodeToMarkdown(child, { listNesting: listNesting + 1, inLink: false, inCode: false })).join('').trim();
        const indent = '  '.repeat(listNesting);
        // Split multi-line list item content into properly indented lines
        const contentLines = content.split('\n');
        const firstLine = indent + bullet + (contentLines[0] || '');
        const rest = contentLines.slice(1).map(l => (l ? indent + '  ' + l : indent + '  ')).join('\n');
        return [firstLine, rest].filter(Boolean).join('\n');
      });
      return lines.join('\n') + '\n\n';
    }

    if (tag === 'li') {
      // Handled in UL/OL parent
      return Array.from(el.childNodes).map(child => nodeToMarkdown(child, { listNesting, inLink: false, inCode: false })).join('');
    }

    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      const text = Array.from(el.childNodes).map(child => nodeToMarkdown(child, { listNesting, inLink: true, inCode })).join('') || (href || '').trim();
      if (!text) return '';
      return convertLinkText(text, href);
    }

    if (tag === 'img') {
      return convertImageToMarkdown(el);
    }

    if (tag === 'figure') {
      const img = el.querySelector('img');
      const caption = el.querySelector('figcaption');
      let out = '';
      if (img) out += convertImageToMarkdown(img) + '\n\n';
      if (caption && caption.textContent.trim()) out += '_' + normalizeWhitespace(caption.textContent) + '_' + '\n\n';
      return out;
    }

    if (tag === 'table') {
      return convertTableToMarkdown(el);
    }

    // Fallback: inline or block depending on display
    const style = window.getComputedStyle(el);
    const isBlock = ['block', 'flex', 'grid', 'table', 'list-item'].includes(style.display);
    const content = Array.from(el.childNodes).map(child => nodeToMarkdown(child, { listNesting, inLink, inCode })).join('');
    if (!content.trim()) return '';
    return isBlock ? content + '\n\n' : content;
  }

  function collapseExtraBlankLines(text) {
    return text
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+\n/g, '\n')
      .trim() + '\n';
  }

  function extractAsMarkdown() {
    const { url, title, publishedAt } = getDocumentMetadata();
    const root = chooseContentRoot(document);

    // Clone to avoid mutating the page, then prune obvious non-content descendants
    const clone = root.cloneNode(true);
    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT, null);
    const toRemove = [];
    while (walker.nextNode()) {
      const el = walker.currentNode;
      if (isElementLikelyNonContent(el)) toRemove.push(el);
    }
    for (const el of toRemove) {
      if (el.parentNode) el.parentNode.removeChild(el);
    }

    const container = document.createElement('div');
    container.appendChild(clone);

    const content = nodeToMarkdown(container, { listNesting: 0, inLink: false, inCode: false });

    const headerLines = [];
    if (title) headerLines.push(`# ${title}`);
    headerLines.push(`URL: <${url}>`);
    if (publishedAt) headerLines.push(`Published: ${publishedAt}`);
    headerLines.push('');
    headerLines.push('---');
    headerLines.push('');

    const full = collapseExtraBlankLines(headerLines.join('\n') + '\n' + content);

    return {
      title,
      url,
      publishedAt,
      markdown: full,
      html: document.documentElement.outerHTML,
      stats: {
        htmlLength: document.documentElement.outerHTML.length,
        markdownLength: full.length
      }
    };
  }

  // Listen for requests from the extension UI
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'HTML_TO_LLM_EXTRACT') {
      try {
        const result = extractAsMarkdown();
        sendResponse({ ok: true, result });
      } catch (error) {
        sendResponse({ ok: false, error: String(error) });
      }
      // Indicate async response is not used
      return true;
    }
  });

  // Expose for quick manual testing in the console
  window.__htmlToLlmExtract = extractAsMarkdown;
})();
