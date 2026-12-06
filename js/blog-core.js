// Pieces shared by the blog list, the posts and the editor: the list of
// posts, filling the post page template, and the RSS feed.
(function (global) {
    'use strict';

    var SITE = 'https://sankha555.github.io';
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    function esc(s) {
        return String(s === undefined || s === null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function parseDate(iso) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
        return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
    }

    function formatDate(iso) {
        var d = parseDate(iso);
        return d ? MONTHS[d.m - 1] + ' ' + d.d + ', ' + d.y : '';
    }

    function tagSlug(tag) {
        return String(tag).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    }

    function postUrl(slug) {
        return '/blog/' + slug + '/';
    }

    function sortPosts(posts) {
        return posts.slice().sort(function (a, b) {
            return (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title);
        });
    }

    function tagsHtml(tags) {
        return (tags || []).map(function (t) {
            return '<a class="post-tag" href="/blog/?tag=' + encodeURIComponent(tagSlug(t)) +
                '" data-tag="' + esc(tagSlug(t)) + '">' + esc(t) + '</a>';
        }).join('');
    }

    // The list on /blog/, newest first and grouped by year.
    // With admin set, drafts are listed too and link to the editor.
    function renderPostList(posts, admin) {
        var visible = sortPosts(posts).filter(function (p) { return admin || !p.draft; });
        if (!visible.length) return '<p class="post-empty">No posts yet.</p>';
        var html = '';
        var year = null;
        visible.forEach(function (p) {
            var d = parseDate(p.date);
            var y = d ? d.y : '';
            if (y !== year) {
                if (year !== null) html += '</ul>';
                html += '<h3 class="post-year" data-year="' + y + '">' + y + '</h3><ul class="post-list">';
                year = y;
            }
            var href = p.draft ? '/blog/edit.html?slug=' + encodeURIComponent(p.slug) : postUrl(p.slug);
            html += '<li class="post-item" data-tags="' + esc((p.tags || []).map(tagSlug).join(' ')) + '">' +
                '<time datetime="' + esc(p.date) + '">' + esc(formatDate(p.date)) + '</time>' +
                '<div class="post-item-main">' +
                '<a class="post-link" href="' + href + '">' + esc(p.title) + '</a>' +
                (p.draft ? ' <span class="draft-badge">draft</span>' : '') +
                '<span class="post-tags">' + tagsHtml(p.tags) + '</span>' +
                (p.summary ? '<div class="post-summary">' + esc(p.summary) + '</div>' : '') +
                '</div></li>';
        });
        return html + '</ul>';
    }

    // Tag filter buttons, most used first.
    function renderTagFilter(posts, admin) {
        var counts = {};
        var names = {};
        posts.forEach(function (p) {
            if (p.draft && !admin) return;
            (p.tags || []).forEach(function (t) {
                var s = tagSlug(t);
                counts[s] = (counts[s] || 0) + 1;
                names[s] = names[s] || t;
            });
        });
        var slugs = Object.keys(counts).sort(function (a, b) {
            return counts[b] - counts[a] || a.localeCompare(b);
        });
        if (!slugs.length) return '';
        return '<button type="button" class="tag-filter active" data-tag="">all</button>' +
            slugs.map(function (s) {
                return '<button type="button" class="tag-filter" data-tag="' + esc(s) + '">' +
                    esc(names[s]) + ' <span class="tag-count">' + counts[s] + '</span></button>';
            }).join('');
    }

    function allTags(posts) {
        var seen = {};
        var out = [];
        posts.forEach(function (p) {
            (p.tags || []).forEach(function (t) {
                if (!seen[tagSlug(t)]) { seen[tagSlug(t)] = true; out.push(t); }
            });
        });
        return out.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
    }

    // Replaces what sits between <!-- NAME:START --> and <!-- NAME:END -->.
    function replaceRegion(html, name, inner) {
        var start = '<!-- ' + name + ':START -->';
        var end = '<!-- ' + name + ':END -->';
        var i = html.indexOf(start);
        var j = html.indexOf(end);
        if (i < 0 || j < i) throw new Error('The page has no ' + name + ' markers.');
        return html.slice(0, i + start.length) + '\n' + inner + '\n' + html.slice(j);
    }

    function removeRegion(html, name) {
        var start = '<!-- ' + name + ':START -->';
        var end = '<!-- ' + name + ':END -->';
        var i = html.indexOf(start);
        var j = html.indexOf(end);
        if (i < 0 || j < i) return html;
        return html.slice(0, i) + html.slice(j + end.length);
    }

    // Fills blog/template.html for one post. contentHtml is the rendered body.
    function fillTemplate(template, post, contentHtml) {
        var values = {
            TITLE: esc(post.title),
            DESCRIPTION: esc(post.summary || ''),
            SLUG: esc(post.slug),
            URL: SITE + postUrl(post.slug),
            DATE_ISO: esc(post.date),
            DATE: esc(formatDate(post.date)),
            TAGS: tagsHtml(post.tags)
        };
        var html = removeRegion(template, 'TEMPLATE-ONLY');
        Object.keys(values).forEach(function (k) {
            html = html.split('{{' + k + '}}').join(values[k]);
        });
        // The body goes in last, so text like "{{TITLE}}" inside it is kept.
        return html.split('{{CONTENT}}').join(contentHtml);
    }

    function buildFeed(posts) {
        var items = sortPosts(posts).filter(function (p) { return !p.draft; }).slice(0, 30);
        var updated = items.length ? items[0].date : new Date().toISOString().slice(0, 10);
        var xml = '<?xml version="1.0" encoding="utf-8"?>\n' +
            '<feed xmlns="http://www.w3.org/2005/Atom">\n' +
            '  <title>Sankha Das — Blog</title>\n' +
            '  <link href="' + SITE + '/blog/"/>\n' +
            '  <link rel="self" href="' + SITE + '/blog/feed.xml"/>\n' +
            '  <id>' + SITE + '/blog/</id>\n' +
            '  <updated>' + updated + 'T00:00:00Z</updated>\n' +
            '  <author><name>Sankha Das</name></author>\n';
        items.forEach(function (p) {
            xml += '  <entry>\n' +
                '    <title>' + esc(p.title) + '</title>\n' +
                '    <link href="' + SITE + postUrl(p.slug) + '"/>\n' +
                '    <id>' + SITE + postUrl(p.slug) + '</id>\n' +
                '    <updated>' + esc(p.updated || p.date) + 'T00:00:00Z</updated>\n' +
                (p.tags || []).map(function (t) { return '    <category term="' + esc(t) + '"/>\n'; }).join('') +
                (p.summary ? '    <summary>' + esc(p.summary) + '</summary>\n' : '') +
                '  </entry>\n';
        });
        return xml + '</feed>\n';
    }

    global.BlogCore = {
        formatDate: formatDate,
        tagSlug: tagSlug,
        postUrl: postUrl,
        sortPosts: sortPosts,
        renderPostList: renderPostList,
        renderTagFilter: renderTagFilter,
        allTags: allTags,
        replaceRegion: replaceRegion,
        fillTemplate: fillTemplate,
        buildFeed: buildFeed
    };
})(window);
