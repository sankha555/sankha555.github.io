// Turns the Markdown of a blog post or of the resources page into HTML.
// Needs marked 12, KaTeX, marked-footnote and highlight.js on the page.
//
// On top of GitHub-flavoured Markdown (tables, task lists, strikethrough):
//   $x^2$, \(x^2\)              inline math
//   $$ ... $$, \[ ... \]        display math
//   ![Caption](img.png)         an image alone in a paragraph becomes a
//                               numbered figure; the alt text is the caption
//   ![Caption](img.png "60%")   same, at 60% of the column width
//   :::theorem Title ... :::    boxed environments (definition, theorem,
//                               lemma, corollary, proposition, example,
//                               proof, remark, note, warning)
//   text[^1] ... [^1]: note     footnotes
(function (global) {
    'use strict';

    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function stripTags(html) {
        return html.replace(/<[^>]*>/g, '');
    }

    function slugify(s) {
        return String(s)
            .toLowerCase()
            .normalize('NFKD').replace(/[̀-ͯ]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 80);
    }

    // Environments of the ::: blocks. Numbered ones share one counter, as in
    // most papers (Definition 1, Theorem 2, Lemma 3, ...).
    var ENVIRONMENTS = {
        definition: { label: 'Definition', numbered: true },
        theorem: { label: 'Theorem', numbered: true },
        lemma: { label: 'Lemma', numbered: true },
        corollary: { label: 'Corollary', numbered: true },
        proposition: { label: 'Proposition', numbered: true },
        claim: { label: 'Claim', numbered: true },
        example: { label: 'Example', numbered: true },
        proof: { label: 'Proof', numbered: false },
        remark: { label: 'Remark', numbered: false },
        note: { label: 'Note', numbered: false },
        warning: { label: 'Warning', numbered: false }
    };

    // Matches the first unescaped "$" or "\(" so text before it is left alone.
    var INLINE_MATH_START = /(?<!\\)\$|\\\(/;
    var INLINE_DOLLAR = /^\$(?!\s)((?:\\[\s\S]|[^\\$])+?)(?<!\s)\$(?!\d)/;
    var INLINE_DOUBLE_DOLLAR = /^\$\$((?:\\[\s\S]|[^\\$])+?)\$\$/;
    var INLINE_PAREN = /^\\\(([\s\S]+?)\\\)/;
    var BLOCK_DOLLAR = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/;
    var BLOCK_BRACKET = /^ {0,3}\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/;
    var CALLOUT = /^ {0,3}:::[ \t]*([A-Za-z]+)[ \t]*([^\n]*)\n([\s\S]*?)\n {0,3}:::[ \t]*(?:\n+|$)/;

    // opts.resolveImage(src) -> src to show (the editor uses it for pasted
    //   images that are not uploaded yet)
    // Returns { html, text } where text is a plain-text excerpt.
    function render(markdown, opts) {
        opts = opts || {};
        var resolveImage = opts.resolveImage || function (s) { return s; };
        var katexMacros = {};
        var images = [];
        var figureCount = 0;
        var envCount = 0;
        var headingIds = {};

        function tex(source, display) {
            return global.katex.renderToString(source.trim(), {
                displayMode: display,
                throwOnError: false,
                macros: katexMacros,
                strict: 'ignore'
            });
        }

        var md = new global.marked.Marked({ gfm: true, breaks: false });
        md.use(global.markedFootnote({ description: 'Footnotes' }));

        md.use({
            extensions: [
                {
                    name: 'blockMath',
                    level: 'block',
                    start: function (src) {
                        var m = src.match(/^ {0,3}(\$\$|\\\[)/m);
                        return m ? m.index : undefined;
                    },
                    tokenizer: function (src) {
                        var m = BLOCK_DOLLAR.exec(src) || BLOCK_BRACKET.exec(src);
                        if (m) return { type: 'blockMath', raw: m[0], text: m[1] };
                    },
                    renderer: function (token) {
                        return '<div class="math-display">' + tex(token.text, true) + '</div>\n';
                    }
                },
                {
                    name: 'inlineMath',
                    level: 'inline',
                    start: function (src) {
                        var m = src.match(INLINE_MATH_START);
                        return m ? m.index : undefined;
                    },
                    tokenizer: function (src) {
                        var m = INLINE_DOUBLE_DOLLAR.exec(src);
                        if (m) return { type: 'inlineMath', raw: m[0], text: m[1], display: true };
                        m = INLINE_DOLLAR.exec(src) || INLINE_PAREN.exec(src);
                        if (m) return { type: 'inlineMath', raw: m[0], text: m[1], display: false };
                    },
                    renderer: function (token) {
                        return tex(token.text, token.display);
                    }
                },
                {
                    name: 'callout',
                    level: 'block',
                    start: function (src) {
                        var m = src.match(/^ {0,3}:::/m);
                        return m ? m.index : undefined;
                    },
                    tokenizer: function (src) {
                        var m = CALLOUT.exec(src);
                        if (!m) return;
                        var token = {
                            type: 'callout',
                            raw: m[0],
                            kind: m[1].toLowerCase(),
                            title: m[2].trim(),
                            tokens: []
                        };
                        this.lexer.blockTokens(m[3], token.tokens);
                        return token;
                    },
                    renderer: function (token) {
                        var env = ENVIRONMENTS[token.kind] ||
                            { label: token.kind.charAt(0).toUpperCase() + token.kind.slice(1), numbered: false };
                        var label = env.label + (env.numbered ? ' ' + (++envCount) : '');
                        var title = token.title ? ' (' + md.parseInline(token.title) + ')' : '';
                        var body = this.parser.parse(token.tokens);
                        if (token.kind === 'proof') {
                            var qed = '<span class="qed">&#8718;</span>';
                            body = /<\/p>\s*$/.test(body) ? body.replace(/<\/p>\s*$/, qed + '</p>\n') : body + qed;
                        }
                        return '<div class="env env-' + escapeHtml(token.kind) + '">' +
                            '<span class="env-label">' + label + title + '.</span> ' + body + '</div>\n';
                    }
                }
            ],
            renderer: {
                heading: function (text, level, raw) {
                    var id = slugify(stripTags(raw)) || 'section';
                    if (headingIds[id] !== undefined) id += '-' + (++headingIds[id]);
                    else headingIds[id] = 0;
                    return '<h' + level + ' id="' + id + '">' + text +
                        '<a class="anchor" href="#' + id + '" aria-label="Link to this section">#</a></h' + level + '>\n';
                },
                code: function (code, info) {
                    var lang = (info || '').trim().split(/\s+/)[0];
                    var hl = global.hljs;
                    var html;
                    if (hl && lang && hl.getLanguage(lang)) {
                        html = hl.highlight(code, { language: lang, ignoreIllegals: true }).value;
                    } else {
                        html = escapeHtml(code);
                    }
                    return '<pre><code class="hljs' + (lang ? ' language-' + escapeHtml(lang) : '') + '">' +
                        html + '</code></pre>\n';
                },
                // Images become placeholders; paragraph() then decides whether
                // they stand alone (a figure) or sit inside text.
                image: function (href, title, text) {
                    var width = '';
                    if (title && /^\s*\d+(\.\d+)?\s*(%|px)\s*$/.test(title)) {
                        width = title.replace(/\s+/g, '');
                        title = null;
                    }
                    var caption = text ? md.parseInline(text) : '';
                    images.push({
                        src: resolveImage(href),
                        alt: stripTags(caption),
                        title: title,
                        width: width,
                        caption: caption
                    });
                    return '\u0000IMG' + (images.length - 1) + '\u0000';
                },
                paragraph: function (text) {
                    if (/^(\s*\u0000IMG\d+\u0000\s*)+$/.test(text)) {
                        var figures = text.match(/\u0000IMG\d+\u0000/g).map(function (ph) {
                            return figure(images[+ph.slice(4, -1)]);
                        });
                        if (figures.length === 1) return figures[0];
                        return '<div class="figure-row">' + figures.join('') + '</div>\n';
                    }
                    return '<p>' + text + '</p>\n';
                },
                link: function (href, title, text) {
                    var external = /^https?:\/\//.test(href || '');
                    return '<a href="' + escapeHtml(href || '') + '"' +
                        (title ? ' title="' + escapeHtml(title) + '"' : '') +
                        (external ? ' target="_blank" rel="noopener"' : '') + '>' + text + '</a>';
                },
                table: function (header, body) {
                    return '<div class="table-wrap"><table><thead>' + header + '</thead>' +
                        (body ? '<tbody>' + body + '</tbody>' : '') + '</table></div>\n';
                }
            }
        });

        function imgTag(img) {
            return '<img src="' + escapeHtml(img.src) + '" alt="' + escapeHtml(img.alt) + '"' +
                (img.title ? ' title="' + escapeHtml(img.title) + '"' : '') + ' loading="lazy">';
        }

        function figure(img) {
            var style = img.width ? ' style="width:' + escapeHtml(img.width) + '"' : '';
            var caption = img.caption
                ? '<figcaption><span class="fig-label">Figure ' + (++figureCount) + '.</span> ' + img.caption + '</figcaption>'
                : '';
            return '<figure' + style + '>' + imgTag(img) + caption + '</figure>\n';
        }

        var html = md.parse(markdown || '');
        // Images inside text, links, lists or tables stay inline.
        html = html.replace(/\u0000IMG(\d+)\u0000/g, function (_, i) { return imgTag(images[+i]); });

        return { html: html };
    }

    // Plain-text excerpt for summaries and the RSS feed.
    function excerpt(markdown, length) {
        var text = (markdown || '')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/\$\$[\s\S]*?\$\$/g, ' ')
            .replace(/\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g, ' ')
            .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
            .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/^ {0,3}(#{1,6}|>|:::\w*|[-*+]|\d+\.)\s*/gm, '')
            .replace(/[*_`~|]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        length = length || 200;
        return text.length > length ? text.slice(0, length).replace(/\s+\S*$/, '') + '…' : text;
    }

    // Front matter: a block of "key: value" lines between "---" lines.
    // Tags are written as [a, b, c].
    function parseFrontMatter(source) {
        var meta = {};
        var body = source || '';
        var m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(body);
        if (m) {
            body = body.slice(m[0].length);
            m[1].split(/\r?\n/).forEach(function (line) {
                var i = line.indexOf(':');
                if (i < 0) return;
                var key = line.slice(0, i).trim();
                var value = line.slice(i + 1).trim();
                if (/^\[.*\]$/.test(value)) {
                    value = value.slice(1, -1).split(',').map(function (t) { return t.trim(); }).filter(Boolean);
                } else if (value === 'true' || value === 'false') {
                    value = value === 'true';
                }
                meta[key] = value;
            });
        }
        return { meta: meta, body: body.replace(/^\s*\n/, '') };
    }

    function stringifyFrontMatter(meta, body) {
        var lines = ['---'];
        Object.keys(meta).forEach(function (key) {
            var value = meta[key];
            if (value === undefined || value === null || value === '') return;
            if (Array.isArray(value)) value = '[' + value.join(', ') + ']';
            lines.push(key + ': ' + String(value).replace(/\s*\n\s*/g, ' '));
        });
        lines.push('---', '');
        return lines.join('\n') + (body || '').replace(/\s+$/, '') + '\n';
    }

    global.SiteMarkdown = {
        render: render,
        excerpt: excerpt,
        parseFrontMatter: parseFrontMatter,
        stringifyFrontMatter: stringifyFrontMatter,
        slugify: slugify,
        escapeHtml: escapeHtml
    };
})(window);
