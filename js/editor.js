// The editor at /blog/edit.html.
//   /blog/edit.html                 new post
//   /blog/edit.html?slug=my-post    edit a post
//   /blog/edit.html?page=resources  edit the resources page
//
// Saving writes everything in one commit through the GitHub API:
//   blog/posts/<slug>.md       the post's Markdown (the source of truth)
//   blog/<slug>/index.html     the post page, rendered from blog/template.html
//   blog/posts.json            the list of posts
//   blog/index.html            the list on /blog/, pre-rendered
//   blog/feed.xml              the Atom feed
//   blog/images/<year>/...     pasted or dropped images
// The resources page is content/resources.md, rendered into resources.html.
(function () {
    'use strict';

    var $ = function (id) { return document.getElementById(id); };
    var M = window.SiteMarkdown;
    var B = window.BlogCore;

    var params = new URLSearchParams(location.search);
    var mode = params.get('page') === 'resources' ? 'resources' : 'post';
    var RESERVED = ['images', 'posts', 'edit', 'index', 'template', 'feed'];
    var RAW = 'https://raw.githubusercontent.com/' + GH.OWNER + '/' + GH.REPO + '/' + GH.BRANCH;

    var ta = $('source');
    var state = {
        originalSlug: null,       // slug the post is saved under, null if new
        posts: [],                // contents of blog/posts.json
        pending: {},              // '/blog/images/..' -> { path, blob, url, uploaded }
        saved: null,              // snapshot of the last saved fields
        busy: false
    };

    // ---------- Small helpers ----------
    function status(text, kind, linkHref, linkText) {
        var el = $('status');
        el.className = 'ed-status' + (kind ? ' ' + kind : '');
        el.textContent = text || '';
        if (linkHref) {
            el.appendChild(document.createTextNode(' '));
            var a = document.createElement('a');
            a.href = linkHref;
            a.target = '_blank';
            a.textContent = linkText;
            el.appendChild(a);
        }
    }

    function today() {
        var d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0');
    }

    function debounce(fn, ms) {
        var t;
        return function () { clearTimeout(t); t = setTimeout(fn, ms); };
    }

    function parseTags(text) {
        var seen = {};
        return text.split(',').map(function (t) { return t.trim().replace(/\s+/g, ' '); })
            .filter(function (t) {
                var k = t.toLowerCase();
                if (!t || seen[k]) return false;
                seen[k] = true;
                return true;
            });
    }

    // Short address made from the title: filler words dropped, at most five
    // words and about 40 characters. "Zero-Knowledge Proofs: A Gentle Intro"
    // becomes "zero-knowledge-proofs-gentle-intro".
    var FILLER = ('a an the of and or in on at for to with from by about into via vs versus ' +
        'is are was were be been do does how what why when which who whom its it this that ' +
        'these those my our your their some notes note').split(' ');

    function shortSlug(title) {
        var words = M.slugify(title).split('-').filter(Boolean);
        var kept = words.filter(function (w) { return FILLER.indexOf(w) < 0; });
        if (!kept.length) kept = words;
        var out = [];
        for (var i = 0; i < kept.length && out.length < 5; i++) {
            if (out.length && (out.join('-') + '-' + kept[i]).length > 40) break;
            out.push(kept[i]);
        }
        return out.join('-').slice(0, 40).replace(/-+$/, '');
    }

    // The address a save will use: the one typed in (or already published),
    // otherwise one made from the title.
    function effectiveSlug(f) {
        return f.slug || shortSlug(f.title) || ('post-' + (f.date || today()));
    }

    function updateAddress() {
        if (mode !== 'post') return;
        var f = fields();
        var slug = effectiveSlug(f);
        if (!f.slug) {
            // Show the number a save would add if the address is already used.
            var used = function (x) {
                return x !== state.originalSlug && (RESERVED.indexOf(x) >= 0 ||
                    state.posts.some(function (p) { return p.slug === x; }));
            };
            for (var n = 2, base = slug; used(slug); n++) slug = base + '-' + n;
        }
        $('address-preview').textContent = f.title || f.slug ? B.postUrl(slug) : '/blog/\u2026/';
        $('address-edit').hidden = !$('address-field').hidden;
    }

    function fields() {
        return {
            title: $('f-title').value.trim(),
            slug: $('f-slug').value.trim(),
            date: $('f-date').value,
            tags: parseTags($('f-tags').value),
            summary: $('f-summary').value.trim(),
            draft: $('f-draft').checked,
            body: ta.value
        };
    }

    function setFields(f) {
        $('f-title').value = f.title || '';
        $('f-slug').value = f.slug || '';
        $('f-date').value = f.date || today();
        $('f-tags').value = (f.tags || []).join(', ');
        $('f-summary').value = f.summary || '';
        $('f-draft').checked = !!f.draft;
        ta.value = f.body || '';
    }

    function snapshot() {
        return JSON.stringify(fields());
    }

    function isDirty() {
        return state.saved !== null && snapshot() !== state.saved;
    }

    function blobToBase64(blob) {
        return new Promise(function (resolve, reject) {
            var r = new FileReader();
            r.onload = function () { resolve(String(r.result).split(',')[1]); };
            r.onerror = function () { reject(r.error); };
            r.readAsDataURL(blob);
        });
    }

    // ---------- Preview ----------
    function resolveImage(src) {
        if (state.pending[src]) return state.pending[src].url;
        // Images already committed may not be deployed yet; show the repo copy.
        if (/^\/blog\/images\//.test(src)) return RAW + src;
        return src;
    }

    function renderPreview() {
        var f = fields();
        var header = '';
        if (mode === 'post') {
            header = '<header class="post-header"><h1 class="post-title">' + M.escapeHtml(f.title || 'Untitled') +
                '</h1><div class="post-meta"><time>' + M.escapeHtml(B.formatDate(f.date)) + '</time>' +
                '<span class="post-tags">' + f.tags.map(function (t) {
                    return '<span class="post-tag">' + M.escapeHtml(t) + '</span>';
                }).join('') + '</span></div></header>';
        } else {
            header = '<h1 class="post-title" style="margin-bottom:1rem">Resources and Papers I Like</h1>';
        }
        $('preview-header').innerHTML = header;
        try {
            $('preview').innerHTML = M.render(f.body, { resolveImage: resolveImage }).html;
        } catch (err) {
            console.error(err);
            $('preview').textContent = 'Could not render the preview: ' + err.message;
        }
    }

    var schedulePreview = debounce(renderPreview, 150);

    // ---------- Unsaved work kept in this browser ----------
    function autosaveKey() {
        return 'editor-autosave:' + (mode === 'resources' ? 'resources' : 'post:' + (state.originalSlug || 'new'));
    }

    var autosave = debounce(function () {
        try {
            if (isDirty()) {
                localStorage.setItem(autosaveKey(), JSON.stringify({ fields: fields(), at: Date.now() }));
            } else {
                localStorage.removeItem(autosaveKey());
            }
        } catch (e) { /* storage full or blocked */ }
    }, 600);

    function offerRestore() {
        var saved;
        try { saved = JSON.parse(localStorage.getItem(autosaveKey()) || 'null'); } catch (e) { saved = null; }
        if (!saved || JSON.stringify(saved.fields) === state.saved) return;
        $('restore-text').textContent = 'You have unsaved changes from ' +
            new Date(saved.at).toLocaleString() + '.';
        $('restore-banner').hidden = false;
        $('restore-btn').onclick = function () {
            setFields(saved.fields);
            $('restore-banner').hidden = true;
            onChange();
        };
        $('discard-btn').onclick = function () {
            try { localStorage.removeItem(autosaveKey()); } catch (e) { /* ignore */ }
            $('restore-banner').hidden = true;
        };
    }

    function onChange() {
        updateAddress();
        schedulePreview();
        autosave();
        updateSaveLabel();
    }

    // ---------- Editing the text ----------
    // Replaces the selection, keeping the browser's undo history when it can.
    function insert(text, selStart, selEnd) {
        ta.focus();
        var start = ta.selectionStart;
        var ok = false;
        try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
        if (!ok) ta.setRangeText(text, start, ta.selectionEnd, 'end');
        if (selStart !== undefined) ta.setSelectionRange(start + selStart, start + (selEnd === undefined ? selStart : selEnd));
        onChange();
    }

    function selected() {
        return ta.value.slice(ta.selectionStart, ta.selectionEnd);
    }

    function wrap(before, after, placeholder) {
        var sel = selected() || placeholder;
        insert(before + sel + after, before.length, before.length + sel.length);
    }

    // Text that must sit on its own lines (a table, an equation, ...).
    function insertBlock(text, selStart, selEnd) {
        var before = ta.value.slice(0, ta.selectionStart);
        var after = ta.value.slice(ta.selectionEnd);
        var pre = before === '' || /\n\n$/.test(before) ? '' : (/\n$/.test(before) ? '\n' : '\n\n');
        var post = after === '' || /^\n\n/.test(after) ? '\n' : (/^\n/.test(after) ? '\n' : '\n\n');
        insert(pre + text + post,
            selStart === undefined ? undefined : pre.length + selStart,
            selEnd === undefined ? undefined : pre.length + selEnd);
    }

    // Adds (or removes) a prefix at the start of every selected line.
    function prefixLines(makePrefix) {
        var v = ta.value;
        var start = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
        var end = v.indexOf('\n', ta.selectionEnd);
        if (end < 0) end = v.length;
        var lines = v.slice(start, end).split('\n');
        var all = lines.every(function (l, i) { return l.indexOf(makePrefix(i)) === 0; });
        var out = lines.map(function (l, i) {
            return all ? l.slice(makePrefix(i).length) : makePrefix(i) + l;
        }).join('\n');
        ta.setSelectionRange(start, end);
        insert(out, 0, out.length);
    }

    function heading(level) {
        var hashes = '#'.repeat(level) + ' ';
        var v = ta.value;
        var start = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
        var end = v.indexOf('\n', start);
        if (end < 0) end = v.length;
        var line = v.slice(start, end).replace(/^#{1,6}\s*/, '');
        var text = (v.slice(start, end).indexOf(hashes) === 0 ? '' : hashes) + (line || 'Heading');
        ta.setSelectionRange(start, end);
        insert(text, text.length - (line || 'Heading').length, text.length);
    }

    function insertLink() {
        var sel = selected();
        if (/^https?:\/\/\S+$/.test(sel)) {
            insert('[link text](' + sel + ')', 1, 10);
        } else {
            var text = sel || 'link text';
            var s = '[' + text + '](https://)';
            insert(s, text.length + 3, s.length - 1);
        }
    }

    function insertTable() {
        var size = prompt('Table size, as columns x rows (not counting the header row):', '3x3');
        if (!size) return;
        var m = /(\d+)\s*[x×*,\s]\s*(\d+)/.exec(size);
        var cols = m ? Math.min(+m[1], 20) : 3;
        var rows = m ? Math.min(+m[2], 100) : 3;
        var header = [];
        var rule = [];
        var empty = [];
        for (var c = 1; c <= cols; c++) {
            header.push('Column ' + c);
            rule.push('---');
            empty.push('   ');
        }
        var lines = ['| ' + header.join(' | ') + ' |', '| ' + rule.join(' | ') + ' |'];
        for (var r = 0; r < rows; r++) lines.push('| ' + empty.join(' | ') + ' |');
        insertBlock(lines.join('\n'), 2, 2 + header[0].length);
    }

    function insertFootnote() {
        var used = (ta.value.match(/\[\^(\d+)\]/g) || []).map(function (s) { return +s.slice(2, -1); });
        var n = used.length ? Math.max.apply(null, used) + 1 : 1;
        var ref = '[^' + n + ']';
        insert(ref);
        var def = '[^' + n + ']: ';
        var v = ta.value.replace(/\s+$/, '');
        var addition = '\n\n' + def;
        ta.setSelectionRange(v.length, ta.value.length);
        insert(addition, addition.length);
    }

    function insertEnvironment(kind) {
        var body = selected() || (kind === 'proof' ? 'Proof goes here.' : 'Statement goes here.');
        var head = ':::' + kind + '\n';
        insertBlock(head + body + '\n:::', head.length, head.length + body.length);
    }

    var COMMANDS = {
        h2: function () { heading(2); },
        h3: function () { heading(3); },
        bold: function () { wrap('**', '**', 'bold text'); },
        italic: function () { wrap('*', '*', 'italic text'); },
        strike: function () { wrap('~~', '~~', 'struck text'); },
        code: function () { wrap('`', '`', 'code'); },
        link: insertLink,
        ul: function () { prefixLines(function () { return '- '; }); },
        ol: function () { prefixLines(function (i) { return (i + 1) + '. '; }); },
        quote: function () { prefixLines(function () { return '> '; }); },
        math: function () { wrap('$', '$', 'x^2'); },
        displaymath: function () {
            var sel = selected() || 'E = mc^2';
            insertBlock('$$\n' + sel + '\n$$', 3, 3 + sel.length);
        },
        image: function () { $('image-input').click(); },
        table: insertTable,
        codeblock: function () {
            var sel = selected() || 'code';
            insertBlock('```python\n' + sel + '\n```', 3, 9);
        },
        footnote: insertFootnote,
        hr: function () { insertBlock('---'); },
        help: function () {
            var help = $('help');
            help.hidden = !help.hidden;
            $('help-btn').setAttribute('aria-expanded', String(!help.hidden));
            if (!help.hidden) help.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    };

    // ---------- Images ----------
    function canvasBlob(canvas, type, quality) {
        return new Promise(function (resolve) { canvas.toBlob(resolve, type, quality); });
    }

    var EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };

    // Shrinks very large images (e.g. retina screenshots) before upload.
    async function prepareImage(file) {
        var type = file.type;
        if (type === 'image/gif' || type === 'image/svg+xml' || !window.createImageBitmap) {
            return { blob: file, ext: EXT[type] || 'png' };
        }
        var bitmap;
        try { bitmap = await createImageBitmap(file); } catch (e) { return { blob: file, ext: EXT[type] || 'png' }; }
        var MAX = 2000;
        var scale = Math.min(1, MAX / bitmap.width);
        if (scale === 1 && file.size <= 1500000) return { blob: file, ext: EXT[type] || 'png' };
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        var blob;
        if (type === 'image/jpeg') {
            blob = await canvasBlob(canvas, 'image/jpeg', 0.9);
        } else {
            blob = await canvasBlob(canvas, 'image/png');
            if (blob && blob.size > 1500000) {
                var webp = await canvasBlob(canvas, 'image/webp', 0.9);
                if (webp && webp.type === 'image/webp' && webp.size < blob.size) blob = webp;
            }
        }
        if (!blob || blob.size >= file.size) return { blob: file, ext: EXT[type] || 'png' };
        return { blob: blob, ext: EXT[blob.type] || 'png' };
    }

    async function addImages(files) {
        var images = Array.prototype.filter.call(files, function (f) { return /^image\//.test(f.type); });
        if (!images.length) return;
        status('Adding ' + images.length + ' image' + (images.length > 1 ? 's' : '') + '…');
        var snippets = [];
        for (var i = 0; i < images.length; i++) {
            var prepared = await prepareImage(images[i]);
            var name = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.' + prepared.ext;
            var path = 'blog/images/' + new Date().getFullYear() + '/' + name;
            state.pending['/' + path] = {
                path: path,
                blob: prepared.blob,
                url: URL.createObjectURL(prepared.blob),
                uploaded: false
            };
            snippets.push('![Caption](/' + path + ')');
        }
        // Consecutive lines in one paragraph show up side by side.
        var text = snippets.join('\n');
        insertBlock(text, 2, 9);
        status('Image added. Type its caption between the brackets; it uploads when you save.');
    }

    // Images referenced by the text that are not in the repository yet.
    async function imageChanges(text) {
        var out = [];
        var keys = Object.keys(state.pending);
        for (var i = 0; i < keys.length; i++) {
            var img = state.pending[keys[i]];
            if (!img.uploaded && text.indexOf(keys[i]) >= 0) {
                out.push({ path: img.path, base64: await blobToBase64(img.blob), image: keys[i] });
            }
        }
        return out;
    }

    function markUploaded(changes) {
        changes.forEach(function (c) { if (c.image) state.pending[c.image].uploaded = true; });
    }

    // ---------- Paste ----------
    // Cells copied from Excel / Google Sheets arrive as tab-separated text.
    function tsvToTable(text) {
        var lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
        if (lines.length < 2) return null;
        var rows = lines.map(function (l) { return l.split('\t'); });
        var cols = rows[0].length;
        if (cols < 2 || !rows.every(function (r) { return r.length === cols; })) return null;
        var cell = function (s) { return s.trim().replace(/\|/g, '\\|') || ' '; };
        var out = ['| ' + rows[0].map(cell).join(' | ') + ' |',
            '|' + rows[0].map(function () { return ' --- '; }).join('|') + '|'];
        rows.slice(1).forEach(function (r) { out.push('| ' + r.map(cell).join(' | ') + ' |'); });
        return out.join('\n');
    }

    function onPaste(e) {
        var cd = e.clipboardData;
        if (!cd) return;
        var files = [];
        for (var i = 0; i < cd.items.length; i++) {
            if (cd.items[i].kind === 'file' && /^image\//.test(cd.items[i].type)) files.push(cd.items[i].getAsFile());
        }
        if (files.length) {
            e.preventDefault();
            addImages(files);
            return;
        }
        var text = cd.getData('text/plain');
        if (/^https?:\/\/\S+$/.test(text.trim()) && selected() && !/\n/.test(selected())) {
            e.preventDefault();
            insert('[' + selected() + '](' + text.trim() + ')');
            return;
        }
        if (text.indexOf('\t') >= 0) {
            var table = tsvToTable(text);
            if (table) {
                e.preventDefault();
                insertBlock(table);
            }
        }
    }

    // ---------- Loading ----------
    async function loadPosts() {
        try {
            state.posts = JSON.parse((await GH.readFile('blog/posts.json')) || '[]');
        } catch (e) {
            state.posts = [];
        }
        var tags = B.allTags(state.posts);
        $('tag-options').innerHTML = tags.map(function (t) {
            return '<option value="' + M.escapeHtml(t) + '">';
        }).join('');
        var box = $('tag-suggestions');
        if (tags.length) {
            box.textContent = 'Existing tags: ';
            tags.forEach(function (t) {
                var b = document.createElement('button');
                b.type = 'button';
                b.textContent = t;
                b.addEventListener('click', function () {
                    var current = parseTags($('f-tags').value);
                    if (!current.some(function (c) { return c.toLowerCase() === t.toLowerCase(); })) current.push(t);
                    $('f-tags').value = current.join(', ');
                    onChange();
                });
                box.appendChild(b);
            });
        }
    }

    async function loadContent() {
        if (mode === 'resources') {
            document.title = 'Edit resources | Sankha Das';
            $('mode-label').textContent = 'Resources page';
            $('back-link').href = '/resources.html';
            $('back-link').textContent = '← Resources';
            $('post-meta').hidden = true;
            $('draft-box').hidden = true;
            $('view-link').href = '/resources.html';
            $('view-link').hidden = false;
            var md = await GH.readFile('content/resources.md');
            setFields({ body: md || '' });
            return;
        }

        var slug = params.get('slug');
        if (!slug) {
            $('mode-label').textContent = 'New post';
            setFields({ date: today() });
            return;
        }
        var source = await GH.readFile('blog/posts/' + slug + '.md');
        if (source === null) throw new Error('There is no post called "' + slug + '".');
        var parsed = M.parseFrontMatter(source);
        state.originalSlug = slug;
        setFields({
            title: parsed.meta.title,
            slug: slug,
            date: parsed.meta.date,
            tags: parsed.meta.tags || [],
            summary: parsed.meta.summary,
            draft: parsed.meta.draft === true,
            body: parsed.body
        });
        $('mode-label').textContent = 'Editing post';
        document.title = 'Edit: ' + (parsed.meta.title || slug) + ' | Sankha Das';
        $('delete-btn').hidden = false;
        updateViewLink();
    }

    function updateViewLink() {
        if (mode !== 'post') return;
        var entry = state.posts.filter(function (p) { return p.slug === state.originalSlug; })[0];
        var live = state.originalSlug && entry && !entry.draft;
        $('view-link').hidden = !live;
        if (live) $('view-link').href = B.postUrl(state.originalSlug);
    }

    function updateSaveLabel() {
        var label = mode === 'resources' ? 'Publish' : ($('f-draft').checked ? 'Save draft' : 'Publish');
        $('save-btn').textContent = label + (isDirty() ? ' •' : '');
    }

    // ---------- Saving ----------
    function setBusy(busy) {
        state.busy = busy;
        ['save-btn', 'delete-btn', 'rebuild-btn'].forEach(function (id) { $(id).disabled = busy; });
    }

    // posts.json, the pre-rendered list on /blog/ and the feed.
    async function listChanges(posts) {
        var indexHtml = await GH.readFile('blog/index.html');
        indexHtml = B.replaceRegion(indexHtml, 'POSTS', B.renderPostList(posts, false));
        indexHtml = B.replaceRegion(indexHtml, 'TAGS', B.renderTagFilter(posts, false));
        return [
            { path: 'blog/posts.json', content: JSON.stringify(B.sortPosts(posts), null, 2) + '\n' },
            { path: 'blog/index.html', content: indexHtml },
            { path: 'blog/feed.xml', content: B.buildFeed(posts) }
        ];
    }

    function postPage(template, entry, body) {
        var page = Object.assign({}, entry, { summary: entry.summary || M.excerpt(body, 160) });
        return B.fillTemplate(template, page, M.render(body).html);
    }

    function validatePost(f) {
        if (!f.title) return 'Give the post a title.';
        if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug)) {
            return 'The address may only use lowercase letters, digits and single dashes.';
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return 'Pick a date.';
        return null;
    }

    async function savePost() {
        var f = fields();
        var typed = !!f.slug;
        f.slug = effectiveSlug(f);
        var problem = validatePost(f);
        if (problem) { status(problem, 'err'); return; }

        var posts = JSON.parse((await GH.readFile('blog/posts.json')) || '[]');
        var taken = function (slug) {
            return slug !== state.originalSlug &&
                (RESERVED.indexOf(slug) >= 0 || posts.some(function (p) { return p.slug === slug; }));
        };
        if (taken(f.slug)) {
            if (typed) {
                status(RESERVED.indexOf(f.slug) >= 0
                    ? '/blog/' + f.slug + '/ is reserved; pick another address.'
                    : 'Another post already uses /blog/' + f.slug + '/.', 'err');
                return;
            }
            // Made from the title: add a number until it is free.
            var base = f.slug;
            for (var n = 2; taken(f.slug); n++) f.slug = base + '-' + n;
        }
        var previous = posts.filter(function (p) { return p.slug === state.originalSlug; })[0];
        posts = posts.filter(function (p) { return p.slug !== state.originalSlug; });
        var entry = { slug: f.slug, title: f.title, date: f.date, tags: f.tags };
        if (f.summary) entry.summary = f.summary;
        if (f.draft) entry.draft = true;
        if (previous && !f.draft) entry.updated = today();
        posts.push(entry);

        var changes = [{
            path: 'blog/posts/' + f.slug + '.md',
            content: M.stringifyFrontMatter({
                title: f.title, date: f.date, tags: f.tags, summary: f.summary, draft: f.draft
            }, f.body)
        }];
        if (state.originalSlug && state.originalSlug !== f.slug) {
            changes.push({ path: 'blog/posts/' + state.originalSlug + '.md', remove: true });
            changes.push({ path: 'blog/' + state.originalSlug + '/index.html', remove: true });
        }
        if (f.draft) {
            changes.push({ path: 'blog/' + f.slug + '/index.html', remove: true });
        } else {
            var template = await GH.readFile('blog/template.html');
            changes.push({ path: 'blog/' + f.slug + '/index.html', content: postPage(template, entry, f.body) });
        }
        var images = await imageChanges(f.body);
        changes = changes.concat(images, await listChanges(posts));

        await GH.commitFiles(changes, (f.draft ? 'Save draft' : 'Publish') + ': ' + f.title);
        markUploaded(images);
        state.posts = posts;

        var oldKey = autosaveKey();
        state.originalSlug = f.slug;
        $('f-slug').value = f.slug;
        updateAddress();
        try { localStorage.removeItem(oldKey); localStorage.removeItem(autosaveKey()); } catch (e) { /* ignore */ }
        history.replaceState(null, '', '/blog/edit.html?slug=' + encodeURIComponent(f.slug));
        $('mode-label').textContent = 'Editing post';
        $('delete-btn').hidden = false;
        updateViewLink();

        if (f.draft) {
            status('Draft saved. It is not on the blog.', 'ok');
        } else {
            status('Published. GitHub Pages takes about a minute to update:', 'ok', B.postUrl(f.slug), 'view post');
        }
    }

    async function saveResources() {
        var body = ta.value;
        var page = await GH.readFile('resources.html');
        page = B.replaceRegion(page, 'RESOURCES', M.render(body).html);
        var images = await imageChanges(body);
        var changes = [
            { path: 'content/resources.md', content: body.replace(/\s+$/, '') + '\n' },
            { path: 'resources.html', content: page }
        ].concat(images);
        await GH.commitFiles(changes, 'Update resources page');
        markUploaded(images);
        try { localStorage.removeItem(autosaveKey()); } catch (e) { /* ignore */ }
        status('Published. GitHub Pages takes about a minute to update:', 'ok', '/resources.html', 'view page');
    }

    async function save() {
        if (state.busy) return;
        setBusy(true);
        status('Saving…');
        try {
            if (mode === 'resources') await saveResources();
            else await savePost();
            if (!/err/.test($('status').className)) {
                state.saved = snapshot();
                updateSaveLabel();
            }
        } catch (err) {
            console.error(err);
            status('Could not save. ' + err.message, 'err');
        } finally {
            setBusy(false);
        }
    }

    async function deletePost() {
        if (!state.originalSlug || state.busy) return;
        if (!confirm('Delete "' + ($('f-title').value || state.originalSlug) + '" for good?')) return;
        setBusy(true);
        status('Deleting…');
        try {
            var slug = state.originalSlug;
            var posts = JSON.parse((await GH.readFile('blog/posts.json')) || '[]')
                .filter(function (p) { return p.slug !== slug; });
            var changes = [
                { path: 'blog/posts/' + slug + '.md', remove: true },
                { path: 'blog/' + slug + '/index.html', remove: true }
            ].concat(await listChanges(posts));
            await GH.commitFiles(changes, 'Delete post: ' + slug);
            try { localStorage.removeItem(autosaveKey()); } catch (e) { /* ignore */ }
            state.saved = snapshot();
            location.href = '/blog/';
        } catch (err) {
            console.error(err);
            status('Could not delete. ' + err.message, 'err');
            setBusy(false);
        }
    }

    // Regenerates every page made from Markdown, e.g. after editing the template.
    async function rebuildAll() {
        if (state.busy) return;
        if (!confirm('Regenerate every post page, the blog list, the feed and the resources page?')) return;
        setBusy(true);
        status('Rebuilding…');
        try {
            var posts = JSON.parse((await GH.readFile('blog/posts.json')) || '[]');
            var template = await GH.readFile('blog/template.html');
            var changes = [];
            for (var i = 0; i < posts.length; i++) {
                var p = posts[i];
                if (p.draft) continue;
                status('Rebuilding ' + (i + 1) + ' of ' + posts.length + '…');
                var source = await GH.readFile('blog/posts/' + p.slug + '.md');
                if (source === null) continue;
                changes.push({
                    path: 'blog/' + p.slug + '/index.html',
                    content: postPage(template, p, M.parseFrontMatter(source).body)
                });
            }
            changes = changes.concat(await listChanges(posts));
            var resources = await GH.readFile('content/resources.md');
            if (resources !== null) {
                var page = B.replaceRegion(await GH.readFile('resources.html'), 'RESOURCES', M.render(resources).html);
                changes.push({ path: 'resources.html', content: page });
            }
            var sha = await GH.commitFiles(changes, 'Rebuild blog and resources pages');
            status(sha ? 'Rebuilt all pages.' : 'Nothing to rebuild.', 'ok');
        } catch (err) {
            console.error(err);
            status('Could not rebuild. ' + err.message, 'err');
        } finally {
            setBusy(false);
        }
    }

    // ---------- Wiring ----------
    function bindEditor() {
        ta.addEventListener('input', onChange);
        ['f-title', 'f-slug', 'f-date', 'f-tags', 'f-summary', 'f-draft'].forEach(function (id) {
            $(id).addEventListener('input', onChange);
            $(id).addEventListener('change', onChange);
        });
        $('f-title').addEventListener('input', updateAddress);
        $('f-slug').addEventListener('input', updateAddress);
        $('f-slug').addEventListener('blur', function () {
            var v = $('f-slug').value;
            if (v) $('f-slug').value = M.slugify(v);
            updateAddress();
        });
        $('address-edit').addEventListener('click', function () {
            $('address-field').hidden = false;
            updateAddress();
            $('f-slug').focus();
        });

        $('toolbar').addEventListener('mousedown', function (e) {
            // Keep the text selection while clicking toolbar buttons.
            if (e.target.closest('button')) e.preventDefault();
        });
        $('toolbar').addEventListener('click', function (e) {
            var btn = e.target.closest('button[data-cmd]');
            if (btn && COMMANDS[btn.dataset.cmd]) COMMANDS[btn.dataset.cmd]();
        });
        $('env-select').addEventListener('change', function () {
            var kind = this.value;
            this.value = '';
            if (kind) insertEnvironment(kind);
        });
        $('image-input').addEventListener('change', function () {
            addImages(this.files);
            this.value = '';
        });

        ta.addEventListener('paste', onPaste);
        var write = ta.parentNode;
        ['dragenter', 'dragover'].forEach(function (type) {
            ta.addEventListener(type, function (e) {
                if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) {
                    e.preventDefault();
                    write.classList.add('dragging');
                }
            });
        });
        ['dragleave', 'drop'].forEach(function (type) {
            ta.addEventListener(type, function () { write.classList.remove('dragging'); });
        });
        ta.addEventListener('drop', function (e) {
            if (e.dataTransfer && e.dataTransfer.files.length) {
                e.preventDefault();
                var pos = document.caretPositionFromPoint
                    ? document.caretPositionFromPoint(e.clientX, e.clientY)
                    : null;
                if (pos && pos.offsetNode === ta) ta.setSelectionRange(pos.offset, pos.offset);
                addImages(e.dataTransfer.files);
            }
        });

        // Keep the preview roughly in step with the text while scrolling.
        ta.addEventListener('scroll', function () {
            var pane = $('preview-pane');
            var ratio = ta.scrollTop / Math.max(1, ta.scrollHeight - ta.clientHeight);
            pane.scrollTop = ratio * (pane.scrollHeight - pane.clientHeight);
        });

        document.addEventListener('keydown', function (e) {
            if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
            var k = e.key.toLowerCase();
            if (k === 's') { e.preventDefault(); save(); return; }
            if (document.activeElement !== ta) return;
            if (k === 'b') { e.preventDefault(); COMMANDS.bold(); }
            else if (k === 'i') { e.preventDefault(); COMMANDS.italic(); }
            else if (k === 'k') { e.preventDefault(); COMMANDS.link(); }
        });

        document.querySelectorAll('.ed-tabs button').forEach(function (btn) {
            btn.addEventListener('click', function () {
                document.querySelectorAll('.ed-tabs button').forEach(function (b) {
                    b.classList.toggle('active', b === btn);
                });
                $('panes').setAttribute('data-view', btn.dataset.view);
                if (btn.dataset.view === 'preview') renderPreview();
            });
        });

        $('save-btn').addEventListener('click', save);
        $('delete-btn').addEventListener('click', deletePost);
        $('rebuild-btn').addEventListener('click', rebuildAll);

        window.addEventListener('beforeunload', function (e) {
            if (isDirty()) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    }

    function showSignIn(message) {
        $('editor').hidden = true;
        $('user-box').hidden = true;
        $('signin-panel').hidden = false;
        $('signin-error').textContent = message || '';
        $('token-input').focus();
    }

    async function startEditor() {
        $('signin-panel').hidden = true;
        $('user-box').hidden = false;
        $('user-name').textContent = 'Signed in as ' + GH.OWNER;
        $('editor').hidden = false;
        status('Loading…');
        try {
            await loadPosts();
            await loadContent();
            state.saved = snapshot();
            updateAddress();
            renderPreview();
            updateSaveLabel();
            offerRestore();
            status('');
            ta.focus();
        } catch (err) {
            console.error(err);
            status(err.message, 'err');
        }
    }

    function init() {
        bindEditor();

        $('signout-btn').addEventListener('click', function () {
            if (isDirty() && !confirm('Sign out and leave your unsaved changes in this browser?')) return;
            state.saved = null;
            GH.signOut();
            location.reload();
        });

        $('signin-form').addEventListener('submit', async function (e) {
            e.preventDefault();
            $('signin-error').textContent = 'Checking…';
            try {
                await GH.signIn($('token-input').value);
                $('token-input').value = '';
                var back = params.get('return');
                if (back && back.charAt(0) === '/' && back.charAt(1) !== '/') {
                    location.href = back;
                    return;
                }
                startEditor();
            } catch (err) {
                $('signin-error').textContent = err.message;
            }
        });

        if (!GH.isSignedIn()) {
            showSignIn();
            return;
        }
        GH.verify().then(function (ok) {
            if (!ok) showSignIn('Your sign-in has expired or the token was revoked. Paste a new token.');
        }).catch(function () { /* offline: keep going, saving will report it */ });
        startEditor();
    }

    init();
})();
