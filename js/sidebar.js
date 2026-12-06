// Puts the shared left menu (/partials/sidebar.html) into the page.
// The menu looks the same on every page; no link is highlighted.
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
                    window.dispatchEvent(new Event('resize'));
                } else {
                    show(html);
                }
            }
        })
        .catch(function (err) { console.error(err); });
})();
