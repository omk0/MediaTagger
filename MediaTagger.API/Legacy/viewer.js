// Runs in Safari on iOS 6, so it stays within ES3. The pages work without it, only
// plainer: no picking, "show more" opens the next page, a photo does not fit the screen.
(function () {
  function byId(id, within) {
    return within ? within.querySelector('#' + id) : document.getElementById(id);
  }
  function hasClass(node, name) {
    return (' ' + node.className + ' ').indexOf(' ' + name + ' ') >= 0;
  }
  function setClass(node, name, on) {
    if (hasClass(node, name) === on) return;
    node.className = on
      ? node.className + ' ' + name
      : (' ' + node.className + ' ').replace(' ' + name + ' ', ' ').replace(/^ +| +$/g, '');
  }
  function linkOf(node, stop) {
    while (node && node !== stop && node.nodeName !== 'A') node = node.parentNode;
    return node && node.nodeName === 'A' ? node : null;
  }

  // Without a listener Safari on iOS does not show a pressed button as pressed.
  if (document.addEventListener) document.addEventListener('touchstart', function () {}, false);

  if (byId('files')) listPage();
  if (byId('media')) photoPage();

  function listPage() {
    var files = byId('files');
    var tray = byId('tray');
    var pick = byId('pick');
    var save = byId('pick-save');
    var picking = false;

    // ── Show more ──

    // Moves the days of another page in. A day cut in two by the page break becomes one again.
    function join(from, before) {
      var theirs = from.querySelectorAll('.day');
      var ours = files.querySelectorAll('.day');
      if (!theirs.length) return;
      var edge = before ? ours[0] : ours[ours.length - 1];
      var touching = before ? theirs[theirs.length - 1] : theirs[0];
      var merge = edge && edge.firstChild.innerHTML === touching.firstChild.innerHTML;
      var first = files.firstChild;
      var i;
      if (merge) {
        var into = edge.lastChild, tiles = touching.lastChild, start = into.firstChild;
        while (tiles.firstChild) {
          if (before) into.insertBefore(tiles.firstChild, start);
          else into.appendChild(tiles.firstChild);
        }
      }
      for (i = 0; i < theirs.length; i++) {
        if (merge && theirs[i] === touching) continue;
        if (before) files.insertBefore(theirs[i], first);
        else files.appendChild(theirs[i]);
      }
    }

    function load(block, link, before) {
      var request = new XMLHttpRequest();
      var label = link.innerHTML;
      function failed() {
        link.innerHTML = label;
        // The page itself says what is wrong: signed out, or the folder is gone.
        window.location.href = link.href;
      }
      link.innerHTML = 'Завантаження…';
      request.open('GET', link.href, true);
      request.onreadystatechange = function () {
        if (request.readyState !== 4) return;
        if (request.status !== 200) { failed(); return; }
        var page = document.createElement('div');
        page.innerHTML = request.responseText;
        var fresh = byId('files', page);
        if (!fresh) { failed(); return; }
        var height = document.documentElement.scrollHeight;
        var top = window.pageYOffset;
        join(fresh, before);
        block.innerHTML = byId(block.id, page).innerHTML;
        // What was added above must not push away what is being looked at.
        if (before) window.scrollTo(0, top + document.documentElement.scrollHeight - height);
        count();
        rest();
      };
      request.send(null);
    }

    function paged(block, before) {
      block.onclick = function (event) {
        var link = linkOf(event.target, block);
        if (!link || link.href.indexOf('/list?') < 0 || !/[?&]page=\d+$/.test(link.href)) return true;
        if (!link.loading) { link.loading = true; load(block, link, before); }
        return false;
      };
    }
    paged(byId('more'), false);
    paged(byId('less'), true);

    // ── Memory ──

    // An old phone closes the page when too many pictures are decoded at once, so the ones
    // several screens away give theirs back until they are near again.
    var EMPTY = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    var timer = null;
    function rest() {
      var pictures = files.getElementsByTagName('img');
      if (pictures.length <= 120) return;
      var margin = window.innerHeight * 5;
      for (var i = 0; i < pictures.length; i++) {
        var picture = pictures[i];
        var place = picture.getBoundingClientRect();
        var near = place.bottom > -margin && place.top < window.innerHeight + margin;
        var kept = picture.getAttribute('data-src');
        if (near && kept) {
          picture.src = kept;
          picture.removeAttribute('data-src');
        } else if (!near && !kept) {
          if (!picture.getAttribute('width')) picture.setAttribute('width', picture.offsetWidth);
          picture.setAttribute('data-src', picture.src);
          picture.src = EMPTY;
        }
      }
    }
    window.onscroll = function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(rest, 150);
    };

    // ── Picking ──

    if (!pick) return;
    pick.style.display = '';

    function picked() { return files.querySelectorAll('.tile.on'); }
    function count() {
      if (!save) return;
      var n = picked().length;
      save.innerHTML = n ? 'Зберегти (' + n + ')' : 'Зберегти';
      save.disabled = !n;
    }
    function setPicking(on) {
      picking = on;
      pick.innerHTML = on ? 'Скасувати' : 'Вибрати';
      setClass(pick, 'blue', on);
      setClass(document.body, 'picking', on);
      tray.style.display = on ? 'block' : 'none';
      if (!on) {
        var tiles = picked();
        for (var i = 0; i < tiles.length; i++) setClass(tiles[i], 'on', false);
      }
      count();
    }
    pick.onclick = function () { setPicking(!picking); return false; };
    files.onclick = function (event) {
      if (!picking) return true;
      var tile = linkOf(event.target, files);
      if (tile) { setClass(tile, 'on', !hasClass(tile, 'on')); count(); }
      return false;
    };
    byId('pick-all').onclick = function () {
      var tiles = files.querySelectorAll('.tile');
      var on = picked().length < tiles.length;
      for (var i = 0; i < tiles.length; i++) setClass(tiles[i], 'on', on);
      count();
      return false;
    };
    tray.onsubmit = function () {
      var tiles = picked();
      var fields = byId('picked');
      fields.innerHTML = '';
      for (var i = 0; i < tiles.length; i++) {
        var field = document.createElement('input');
        field.type = 'hidden';
        field.name = 'f';
        field.value = tiles[i].getAttribute('data-f');
        fields.appendChild(field);
      }
      return tiles.length > 0;
    };
    count();
  }

  function photoPage() {
    var media = byId('media');
    var stage = byId('stage');
    var prev = byId('prev');
    var next = byId('next');
    var isPhoto = media.nodeName === 'IMG';
    var touch = 'ontouchstart' in window;

    function fit() {
      var width = parseInt(media.getAttribute('data-w'), 10) || media.naturalWidth;
      var height = parseInt(media.getAttribute('data-h'), 10) || media.naturalHeight;
      if (!width || !height) return;
      // Zoomed in, the window is only a part of the page; the layout is already right.
      if (window.innerWidth < document.documentElement.clientWidth - 1) return;
      // The bars lie over a photo, but would cover a video's own controls.
      var bars = isPhoto ? 0 : 90;
      var room = Math.max(200, window.innerHeight);
      var scale = Math.min(document.documentElement.clientWidth / width, (room - bars) / height, 1);
      media.style.width = Math.floor(width * scale) + 'px';
      media.style.height = Math.floor(height * scale) + 'px';
      stage.style.padding = '0';
      stage.style.height = room + 'px';
      media.style.marginTop = Math.floor((room - Math.floor(height * scale)) / 2) + 'px';
    }

    // Replaces the entry in the history, so Back leaves the photo instead of retracing every one.
    function go(link) {
      if (link) window.location.replace(link.href);
    }
    function takeOver(link) {
      if (link) link.onclick = function () { go(link); return false; };
    }

    fit();
    media.onload = fit;
    window.onresize = fit;
    window.onorientationchange = fit;
    takeOver(prev);
    takeOver(next);
    document.onkeydown = function (event) {
      if (event.keyCode === 37) go(prev);
      if (event.keyCode === 39) go(next);
    };

    if (isPhoto) {
      // As in Photos: a tap hides the bars and brings them back.
      media.onclick = function () { setClass(document.body, 'bare', !hasClass(document.body, 'bare')); };
    }

    if (isPhoto && media.addEventListener) {
      var startX = 0, startY = 0, swiping = false;
      media.addEventListener('touchstart', function (event) {
        // Zoomed in, a drag looks around the photo; two fingers are a pinch.
        var zoomed = window.innerWidth < document.documentElement.clientWidth - 1;
        swiping = event.touches.length === 1 && !zoomed;
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
      }, false);
      media.addEventListener('touchmove', function (event) {
        if (event.touches.length !== 1) swiping = false;
        if (!swiping) return;
        var x = Math.abs(event.touches[0].clientX - startX);
        if (x > 10 && x > Math.abs(event.touches[0].clientY - startY)) event.preventDefault();
      }, false);
      media.addEventListener('touchend', function (event) {
        if (!swiping) return;
        swiping = false;
        var x = event.changedTouches[0].clientX - startX;
        var y = event.changedTouches[0].clientY - startY;
        if (Math.abs(x) < 50 || Math.abs(x) < Math.abs(y) * 2) return;
        go(x < 0 ? next : prev);
      }, false);
    }

    window.onload = function () {
      var ahead = next && next.getAttribute('data-img');
      if (ahead) new Image().src = ahead;
      // On an old iPhone this scrolls the address bar out of sight.
      if (touch) setTimeout(function () {
        if (!window.pageYOffset) window.scrollTo(0, 1);
        fit();
      }, 50);
    };
  }
})();
