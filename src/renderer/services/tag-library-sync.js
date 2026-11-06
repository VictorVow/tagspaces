// Keeps the Tag Library the same in TagSpaces web and desktop. Both keep it only
// in localStorage (tsTagLibrary), so this mirrors that key to one JSON file on the
// tagspaces-web nginx. Plain script with no imports: extconfig.js loads this file
// on web, and the same file is imported by the desktop fork
// (src/renderer/services/tag-library-sync.js). Change both together.
//
// Syncs at startup and when the window regains focus. A change from elsewhere is
// broadcast to the app, which holds the library in memory; that's also what stops
// a window left open for days from overwriting newer changes with its old copy.
// (location.reload() is no option: the desktop app blocks renderer navigations.)
// shortcut: last write wins if two windows edit between focus changes, add a
// three-way merge if that ever loses edits.
(function () {
  var HOST = 'https://tagspaces.device.synthfleshop.casa';
  var FILE = HOST + '/tag-library/tag-library.json';
  var AI_FILE = HOST + '/ai-tagger/ai-tag-group.json';
  var KEY = 'tsTagLibrary';
  var SYNCED = 'mmTagLibrarySynced'; // this client has merged into the shared file once
  var DIRTY = 'mmTagLibraryDirty'; // local edit not on the server yet (e.g. off the tailnet)
  var AI_GROUP = 'ai-tagger-joytag'; // owned by the tagger, never stored in the shared file
  var setItem = Storage.prototype.setItem;
  var str = JSON.stringify;

  function isAi(g) {
    return g.uuid === AI_GROUP;
  }
  function notAi(g) {
    return !isAi(g);
  }

  // First sync of a client only: keep everything from both sides. After that the
  // shared file wins, otherwise deleted groups and tags would come back.
  function union(remote, local) {
    var merged = JSON.parse(str(remote));
    local.forEach(function (g) {
      var same = merged.find(function (m) {
        return m.uuid === g.uuid || m.title === g.title;
      });
      if (!same) return merged.push(g);
      same.children = same.children || [];
      (g.children || []).forEach(function (t) {
        if (
          !same.children.some(function (c) {
            return c.title === t.title;
          })
        )
          same.children.push(t);
      });
    });
    return merged;
  }

  function push() {
    var groups = JSON.parse(localStorage.getItem(KEY)).filter(notAi);
    return fetch(FILE, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: str(groups),
    }).then(function (res) {
      if (res.ok) localStorage.removeItem(DIRTY);
    });
  }

  function getJson(url) {
    return fetch(url + '?' + Date.now(), { cache: 'no-store' }).then(
      function (res) {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(url + ': ' + res.status);
        return res.json();
      },
    );
  }

  function sync() {
    return getJson(FILE)
      .then(function (remote) {
        if (remote !== null && !Array.isArray(remote))
          throw new Error('bad tag library');
        var stored = localStorage.getItem(KEY);
        if (remote === null && !stored) return;
        var local = stored ? JSON.parse(stored) : [];
        var mine = local.filter(notAi);
        var next = !localStorage.getItem(SYNCED)
          ? union(remote || [], mine)
          : localStorage.getItem(DIRTY) || remote === null
            ? mine
            : remote;
        return getJson(AI_FILE)
          .catch(function () {
            return null;
          })
          .then(function (ai) {
            ai = ai || local.find(isAi);
            var changed =
              str(next) !== str(mine) || str(ai) !== str(local.find(isAi));
            if (changed) {
              setItem.call(localStorage, KEY, str(next.concat(ai ? [ai] : [])));
              // The app's own channel for "re-read the library". Its handler ignores
              // only its own uuid, so any other uuid refreshes the panel in place.
              new BroadcastChannel('tag-library-sync').postMessage({
                uuid: 'tag-library-sync-script',
                type: 'tagLibraryChanged',
              });
            }
            setItem.call(localStorage, SYNCED, '1');
            if (str(next) !== str(remote)) return push();
          });
      })
      .catch(function (e) {
        console.warn('Tag Library sync skipped:', e);
      });
  }

  // The app writes the key on every Tag Library change.
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this, key, value);
    if (this !== localStorage || key !== KEY) return;
    setItem.call(this, DIRTY, '1');
    // Before the first sync, wait for it: it merges instead of overwriting.
    if (localStorage.getItem(SYNCED))
      push().catch(function () {
        /* DIRTY retries on next sync */
      });
  };

  sync();
  window.addEventListener('focus', sync);
})();
