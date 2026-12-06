// Runs on the blog list, on each post and on the resources page.
// Everyone gets tag filtering on the list; when the site owner is signed in,
// edit buttons appear and the list also shows drafts.
(function () {
    'use strict';

    var page = document.body.getAttribute('data-page');
    var slug = document.body.getAttribute('data-slug');

    // ---- Tag filter on /blog/ ----
    function applyFilter(tag) {
        var buttons = document.querySelectorAll('.tag-filter');
        for (var i = 0; i < buttons.length; i++) {
            buttons[i].classList.toggle('active', buttons[i].getAttribute('data-tag') === tag);
        }
        var items = document.querySelectorAll('.post-item');
        for (var j = 0; j < items.length; j++) {
            var tags = (items[j].getAttribute('data-tags') || '').split(' ');
            items[j].hidden = !!tag && tags.indexOf(tag) < 0;
        }
        // Hide year headings with no posts left under them.
        var years = document.querySelectorAll('.post-year');
        for (var k = 0; k < years.length; k++) {
            var list = years[k].nextElementSibling;
            var any = list && list.querySelector('.post-item:not([hidden])');
            years[k].hidden = !any;
            if (list) list.hidden = !any;
        }
    }

    function currentTag() {
        return new URLSearchParams(location.search).get('tag') || '';
    }

    function setupFilter() {
        document.addEventListener('click', function (e) {
            var el = e.target.closest('.tag-filter, .post-list .post-tag');
            if (!el) return;
            e.preventDefault();
            var tag = el.getAttribute('data-tag') || '';
            var url = new URL(location.href);
            if (tag) url.searchParams.set('tag', tag);
            else url.searchParams.delete('tag');
            history.replaceState(null, '', url);
            applyFilter(tag);
        });
        applyFilter(currentTag());
    }

    // ---- Owner controls ----
    function link(text, href, cls) {
        var a = document.createElement('a');
        a.textContent = text;
        a.href = href;
        if (cls) a.className = cls;
        return a;
    }

    function setupAdmin() {
        var bar = document.getElementById('site-admin');
        if (!bar || !window.GH) return;
        var here = encodeURIComponent(location.pathname + location.search);

        if (!GH.isSignedIn()) {
            bar.appendChild(link('Sign in to edit', '/blog/edit.html?signin=1&return=' + here, 'admin-signin'));
            return;
        }

        bar.classList.add('signed-in');
        if (page === 'blog-index') {
            bar.appendChild(link('+ New post', '/blog/edit.html', 'admin-btn'));
        } else if (page === 'post' && slug) {
            bar.appendChild(link('Edit this post', '/blog/edit.html?slug=' + encodeURIComponent(slug), 'admin-btn'));
        } else if (page === 'resources') {
            bar.appendChild(link('Edit this page', '/blog/edit.html?page=resources', 'admin-btn'));
        }
        var out = link('Sign out', '#', 'admin-signout');
        out.addEventListener('click', function (e) {
            e.preventDefault();
            GH.signOut();
            location.reload();
        });
        bar.appendChild(out);

        // The owner sees the latest list straight from the repository,
        // including drafts and posts GitHub Pages has not deployed yet.
        if (page === 'blog-index' && window.BlogCore) {
            GH.readFile('blog/posts.json').then(function (text) {
                var posts = JSON.parse(text || '[]');
                document.getElementById('post-list').innerHTML = BlogCore.renderPostList(posts, true);
                document.getElementById('tag-filter').innerHTML = BlogCore.renderTagFilter(posts, true);
                applyFilter(currentTag());
            }).catch(function (err) {
                console.error(err);
            });
        }
    }

    if (page === 'blog-index') setupFilter();
    setupAdmin();
})();
