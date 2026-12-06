// Puts the shared left menu (/partials/sidebar.html) into the page.
// Include it right after the placeholder:
//   <div class="col-md-4 pt-5" id="site-sidebar"></div>
//   <script src="/js/sidebar.js"></script>
// The menu is cached for the browser session, so after the first page it
// appears at once instead of after a network round trip.
(function () {
    'use strict';

    var URL_ = '/partials/sidebar.html';
    var CACHE_KEY = 'site-sidebar-v1';
    var slot = document.getElementById('site-sidebar');
    if (!slot) return;

    function normalise(path) {
        return path.replace(/index\.html$/, '').replace(/\/+$/, '') || '/';
    }

    function markActive() {
        var here = normalise(location.pathname);
        var links = slot.querySelectorAll('a.menulink');
        for (var i = 0; i < links.length; i++) {
            var href = links[i].getAttribute('href');
            if (!href || href.charAt(0) !== '/') continue;
            var target = normalise(href);
            // "/blog" also covers every post under /blog/.
            var active = target === '/' ? here === '/' : (here === target || here.indexOf(target + '/') === 0);
            links[i].classList.toggle('active', active);
        }
    }

    var cropLoaded = false;
    function loadCrop() {
        if (cropLoaded) return;
        cropLoaded = true;
        var s = document.createElement('script');
        s.src = '/js/profile-crop.js';
        document.body.appendChild(s);
    }

    function show(html) {
        slot.innerHTML = html;
        markActive();
        loadCrop();
    }

    var cached = null;
    try { cached = sessionStorage.getItem(CACHE_KEY); } catch (e) { /* storage blocked */ }
    if (cached) show(cached);

    fetch(URL_, { cache: 'no-cache' })
        .then(function (res) {
            if (!res.ok) throw new Error('Could not load the menu (' + res.status + ')');
            return res.text();
        })
        .then(function (html) {
            try { sessionStorage.setItem(CACHE_KEY, html); } catch (e) { /* ignore */ }
            if (html !== cached) {
                if (cached) {
                    // Menu changed since it was cached: swap it, then redo the crop.
                    slot.innerHTML = html;
                    markActive();
                    window.dispatchEvent(new Event('resize'));
                } else {
                    show(html);
                }
            }
        })
        .catch(function (err) { console.error(err); });
})();
