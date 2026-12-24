// Runs in Safari on iOS 6, so it stays within ES3. The pages work without it, only
// plainer: no picking, the next photos are a link away, a photo does not fit the screen.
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

  if (window.navigator.standalone) homeScreenApp();
  if (byId('master')) splitView();
  if (byId('files')) listPage();
  if (byId('media')) photoPage();
  if (byId('find')) findTag();

  // Opened from the home screen there is no Safari around the page: an ordinary link would
  // leave for it, and every launch starts over instead of where one left off.
  function homeScreenApp() {
    var place = window.location.href;
    // Signing in and the first question are not places to come back to.
    var worth = byId('files') || byId('media') || hasClass(document.body, 'tabbed');
    try {
      if (worth && !window.sessionStorage.getItem('open')) {
        var last = window.localStorage.getItem('place');
        window.sessionStorage.setItem('open', '1');
        if (last && last !== place && last.indexOf(window.location.protocol + '//' + window.location.host + '/') === 0) {
          window.location.replace(last);
          return;
        }
      }
      if (worth) window.localStorage.setItem('place', place);
    } catch (e) { /* private browsing keeps nothing; the app then starts from the beginning */ }

    document.addEventListener('click', function (event) {
      if (event.defaultPrevented) return;
      var link = linkOf(event.target, document);
      if (!link || link.host !== window.location.host) return;
      // Safari can show or hand over a file; here there would be no way back from it.
      if (/^\/(file|certificate\.cer)/.test(link.pathname) || /[?&]zip=/.test(link.search)) return;
      if (link.getAttribute('href') === '#') return;
      event.preventDefault();
      window.location.href = link.href;
    }, false);
  }

  // On an iPad held upright the button to the folder above opens the folders as a popover.
  function splitView() {
    var detail = byId('detail');
    var back = detail.querySelector('.back');
    var folders = byId('master').querySelector('.plain');
    // Each folder is a new page, so the list is brought back to the one that is open.
    function toCurrent() {
      var current = folders.querySelector('.current');
      if (current) folders.scrollTop = current.offsetTop - (folders.clientHeight - current.offsetHeight) / 2;
    }
    toCurrent();
    if (!back) return;
    function show(on) {
      setClass(document.body, 'popped', on);
      folders.style.maxHeight = on ? Math.min(560, window.innerHeight - 170) + 'px' : '';
      toCurrent();
      var veil = byId('veil');
      if (on && !veil) {
        veil = document.createElement('div');
        veil.id = 'veil';
        veil.onclick = function () { show(false); };
        document.body.appendChild(veil);
      } else if (!on && veil) veil.parentNode.removeChild(veil);
    }
    back.onclick = function () {
      var width = window.innerWidth;
      if (width < 700 || width > 999) return true;
      show(!hasClass(document.body, 'popped'));
      return false;
    };
    if (window.addEventListener) window.addEventListener('orientationchange', function () { show(false); }, false);
  }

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

    // Fetches the page behind a link and joins it to this one.
    var loading = false;
    var stopped = false;
    function load(block, link, before) {
      if (loading) return;
      loading = true;
      var request = new XMLHttpRequest();
      link.innerHTML = '<i class="spinner"></i>';
      function failed() {
        loading = false;
        // Trying again by itself would go on for as long as the server is away.
        stopped = true;
        link.innerHTML = 'Не вдалося. Спробувати ще';
      }
      request.open('GET', link.href + '&part=1', true);
      request.onreadystatechange = function () {
        if (request.readyState !== 4) return;
        // Signed out: the page itself asks for the key.
        if (request.status === 401) { window.location.reload(); return; }
        var page = document.createElement('div');
        if (request.status === 200) page.innerHTML = request.responseText;
        var fresh = byId('files', page);
        if (!fresh) { failed(); return; }
        var height = document.documentElement.scrollHeight;
        var top = window.pageYOffset;
        join(fresh, before);
        block.innerHTML = byId(block.id, page).innerHTML;
        // What was added above must not push away what is being looked at.
        if (before) window.scrollTo(0, top + document.documentElement.scrollHeight - height);
        loading = false;
        stopped = false;
        count();
        settle();
      };
      request.send(null);
    }

    function nextLink(block) {
      var link = block.querySelector('.action a');
      return link && /[?&]page=\d+$/.test(link.href) ? link : null;
    }
    function paged(block, before) {
      block.onclick = function (event) {
        var link = linkOf(event.target, block);
        if (!link || link !== nextLink(block)) return true;
        load(block, link, before);
        return false;
      };
    }
    var more = byId('more');
    paged(more, false);
    paged(byId('less'), true);

    // The next photos come two screens before they are needed.
    function reach() {
      var link = nextLink(more);
      if (link && !loading && !stopped && more.getBoundingClientRect().top < window.innerHeight * 3) load(more, link, false);
    }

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
    function settle() {
      reach();
      if (timer) clearTimeout(timer);
      timer = setTimeout(rest, 150);
    }
    // Up to iOS 7 a page hears of scrolling only when it stops, so a moving finger counts too.
    window.onscroll = settle;
    window.onresize = settle;
    if (document.addEventListener) document.addEventListener('touchmove', reach, false);

    // Coming back from a photo: Safari puts it under the bar, so bring it to the middle.
    // Browsers jump to it once more when everything has loaded, hence the second time.
    var touched = false;
    function toTile() {
      var tile = window.location.hash.length > 1 && byId(window.location.hash.substring(1));
      if (tile && !touched) window.scrollTo(0, Math.max(0, tile.getBoundingClientRect().top + window.pageYOffset - window.innerHeight / 2 + 40));
    }
    function touch() { touched = true; }
    if (document.addEventListener) {
      document.addEventListener('touchstart', touch, false);
      document.addEventListener('mousedown', touch, false);
      document.addEventListener('wheel', touch, false);
      document.addEventListener('keydown', touch, false);
      window.addEventListener('load', function () { setTimeout(toTile, 0); }, false);
    }
    setTimeout(toTile, 0);
    setTimeout(settle, 0);

    // ── Picking ──

    if (!pick) return;
    pick.style.display = '';

    var title = byId('bar').getElementsByTagName('h1')[0];
    var named = title.innerHTML;
    function picked() { return files.querySelectorAll('.tile.on'); }
    function count() {
      if (!save) return;
      var n = picked().length;
      save.innerHTML = n ? 'Дії (' + n + ')' : 'Зберегти всі (' + tray.getAttribute('data-count') + ')';
      if (picking) title.innerHTML = n ? 'Вибрано: ' + n : 'Виберіть фото';
    }
    function setPicking(on) {
      picking = on;
      pick.innerHTML = on ? 'Скасувати' : 'Вибрати';
      setClass(pick, 'blue', on);
      setClass(document.body, 'picking', on);
      title.innerHTML = named;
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
      if (!tiles.length) { window.location.href = tray.getAttribute('data-all'); return false; }
      var fields = byId('picked');
      fields.innerHTML = '';
      for (var i = 0; i < tiles.length; i++) {
        var field = document.createElement('input');
        field.type = 'hidden';
        field.name = 'f';
        field.value = tiles[i].getAttribute('data-f');
        fields.appendChild(field);
      }
      return true;
    };
    count();
  }

  // Typing narrows the tags down to the ones with that text in them. What is left in the field
  // when the page is saved becomes a new tag, so a tick empties it: the text had only been a search.
  function findTag() {
    var find = byId('find');
    var options = byId('options');
    var groups = options.getElementsByTagName('ul');
    function narrow() {
      var text = find.value.toLowerCase().replace(/^ +| +$/g, '');
      for (var i = 0; i < groups.length; i++) {
        var rows = groups[i].getElementsByTagName('li');
        var left = 0;
        for (var j = 0; j < rows.length; j++) {
          var shown = !text || rows[j].textContent.toLowerCase().indexOf(text) >= 0;
          rows[j].style.display = shown ? '' : 'none';
          if (shown) left++;
        }
        groups[i].style.display = left ? '' : 'none';
        var heading = groups[i].previousSibling;
        if (heading && heading.nodeName === 'H2') heading.style.display = left ? '' : 'none';
      }
    }
    find.oninput = narrow;
    options.onchange = function () {
      if (!find.value) return;
      find.value = '';
      narrow();
    };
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

    // A device that cannot play the original after all gets the converted one.
    var other = media.getAttribute('data-alt');
    if (other) media.addEventListener('error', function () {
      if (!other) return;
      media.src = other;
      other = null;
      media.load();
      media.play();
    }, false);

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
      // As in Photos: the bars go away by themselves, and a tap brings them back.
      var idle = null;
      var bare = function (on) {
        if (idle) clearTimeout(idle);
        setClass(document.body, 'bare', on);
        if (!on) idle = setTimeout(function () { if (window.pageYOffset < 60) bare(true); }, 5000);
      };
      media.onclick = function () { bare(!hasClass(document.body, 'bare')); };
      // Scrolled down to the details one needs the bars again.
      window.onscroll = function () { if (window.pageYOffset > 60) bare(false); };
      bare(false);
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
