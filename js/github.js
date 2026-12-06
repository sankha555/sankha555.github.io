// Talks to the GitHub API so the site can edit itself.
//
// Signing in means pasting a fine-grained personal access token that belongs
// to the site owner and can write this repository's contents. The token stays
// in this browser's localStorage. GitHub only accepts a commit if the token
// has write access to the repository, so nobody else can change the site
// even if they open the editor.
(function (global) {
    'use strict';

    var OWNER = 'sankha555';
    var REPO = 'sankha555.github.io';
    var BRANCH = 'master';
    var API = 'https://api.github.com';
    var TOKEN_KEY = 'site-editor-token';
    var USER_KEY = 'site-editor-user';

    function store(key, value) {
        try {
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
        } catch (e) { /* storage blocked: stay signed out */ }
    }

    function load(key) {
        try { return localStorage.getItem(key); } catch (e) { return null; }
    }

    function token() { return load(TOKEN_KEY); }

    function isSignedIn() {
        var user = load(USER_KEY);
        return !!token() && !!user && user.toLowerCase() === OWNER.toLowerCase();
    }

    async function request(path, opts) {
        opts = opts || {};
        var headers = {
            'Accept': opts.accept || 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28'
        };
        var t = opts.token || token();
        if (t) headers.Authorization = 'Bearer ' + t;
        var body = opts.body;
        if (body !== undefined && typeof body !== 'string') {
            body = JSON.stringify(body);
            headers['Content-Type'] = 'application/json';
        }
        var res = await fetch(API + path, {
            method: opts.method || 'GET',
            headers: headers,
            body: body,
            cache: 'no-store'
        });
        if (!res.ok) {
            var message = res.statusText;
            try { message = (await res.json()).message || message; } catch (e) { /* not JSON */ }
            var err = new Error('GitHub said: ' + message + ' (' + res.status + ')');
            err.status = res.status;
            throw err;
        }
        if (opts.raw) return res.text();
        if (res.status === 204) return null;
        return res.json();
    }

    // Checks the token belongs to the site owner, then remembers it.
    async function signIn(newToken) {
        newToken = (newToken || '').trim();
        if (!newToken) throw new Error('Paste a token first.');
        var user = await request('/user', { token: newToken });
        if (!user || user.login.toLowerCase() !== OWNER.toLowerCase()) {
            throw new Error('This token belongs to "' + (user && user.login) +
                '". Only ' + OWNER + ' can edit this site.');
        }
        store(TOKEN_KEY, newToken);
        store(USER_KEY, user.login);
        return user;
    }

    function signOut() {
        store(TOKEN_KEY, null);
        store(USER_KEY, null);
    }

    // Confirms the saved token still works (it may have expired or been revoked).
    async function verify() {
        if (!isSignedIn()) return false;
        try {
            var user = await request('/user');
            if (user.login.toLowerCase() === OWNER.toLowerCase()) return true;
        } catch (e) {
            if (e.status !== 401 && e.status !== 403) throw e;
        }
        signOut();
        return false;
    }

    function encodePath(path) {
        return path.split('/').map(encodeURIComponent).join('/');
    }

    // Reads a file of the site. Signed in, it reads the latest commit through
    // the API, so edits show up before GitHub Pages finishes deploying them.
    // Signed out, it reads the deployed copy. Returns null if there is no file.
    async function readFile(path) {
        if (isSignedIn()) {
            try {
                return await request('/repos/' + OWNER + '/' + REPO + '/contents/' +
                    encodePath(path) + '?ref=' + BRANCH,
                    { raw: true, accept: 'application/vnd.github.raw+json' });
            } catch (e) {
                if (e.status === 404) return null;
                throw e;
            }
        }
        var res = await fetch('/' + path, { cache: 'no-cache' });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error('Could not load /' + path + ' (' + res.status + ')');
        return res.text();
    }

    // Writes several files in one commit. Each change is one of
    //   { path, content }   text file
    //   { path, base64 }    binary file (e.g. an image)
    //   { path, remove: true }
    // Removing a file that does not exist is skipped.
    async function commitFiles(changes, message) {
        var repo = '/repos/' + OWNER + '/' + REPO;

        // Upload binary files once; they do not change if the commit is retried.
        var blobs = {};
        for (var i = 0; i < changes.length; i++) {
            var c = changes[i];
            if (c.base64 !== undefined) {
                var blob = await request(repo + '/git/blobs', {
                    method: 'POST',
                    body: { content: c.base64, encoding: 'base64' }
                });
                blobs[c.path] = blob.sha;
            }
        }

        for (var attempt = 0; attempt < 3; attempt++) {
            var ref = await request(repo + '/git/ref/heads/' + BRANCH);
            var head = ref.object.sha;
            var commit = await request(repo + '/git/commits/' + head);
            var tree = await request(repo + '/git/trees/' + commit.tree.sha + '?recursive=1');
            var existing = {};
            tree.tree.forEach(function (entry) { existing[entry.path] = true; });

            var entries = [];
            changes.forEach(function (c) {
                if (c.remove) {
                    if (existing[c.path]) entries.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
                } else if (c.base64 !== undefined) {
                    entries.push({ path: c.path, mode: '100644', type: 'blob', sha: blobs[c.path] });
                } else {
                    entries.push({ path: c.path, mode: '100644', type: 'blob', content: c.content });
                }
            });
            if (!entries.length) return null;

            var newTree = await request(repo + '/git/trees', {
                method: 'POST',
                body: { base_tree: commit.tree.sha, tree: entries }
            });
            var newCommit = await request(repo + '/git/commits', {
                method: 'POST',
                body: { message: message, tree: newTree.sha, parents: [head] }
            });
            try {
                await request(repo + '/git/refs/heads/' + BRANCH, {
                    method: 'PATCH',
                    body: { sha: newCommit.sha }
                });
                return newCommit.sha;
            } catch (e) {
                // Someone pushed in the meantime: build the commit again on top.
                if (e.status !== 422 || attempt === 2) throw e;
            }
        }
    }

    global.GH = {
        OWNER: OWNER,
        REPO: REPO,
        BRANCH: BRANCH,
        isSignedIn: isSignedIn,
        signIn: signIn,
        signOut: signOut,
        verify: verify,
        readFile: readFile,
        commitFiles: commitFiles
    };
})(window);
