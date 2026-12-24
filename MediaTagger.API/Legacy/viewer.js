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

  tellScreen();
  if (window.navigator.standalone) homeScreenApp();
  if (byId('master')) splitView();
  if (byId('files')) listPage();
  if (byId('media')) photoPage();
  if (byId('find')) findTag();
  if (byId('upload')) uploadPage();
  if (document.querySelector('[data-cover]')) lateCovers();

  // The server picks the size of the pictures by this, from the next page on.
  function tellScreen() {
    var side = Math.round(Math.max(window.screen.width, window.screen.height) * (window.devicePixelRatio || 1));
    var known = 'mediatagger_screen=' + side;
    if (side && document.cookie.indexOf(known) < 0) document.cookie = known + '; path=/; max-age=31536000';
  }

  function keepPlace(place) {
    try { window.localStorage.setItem('place', place); } catch (e) { /* see homeScreenApp */ }
  }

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
      if (worth) keepPlace(place);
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

  // A list of names has hundreds of small pictures. Those near the screen come first, and
  // the rest a few at a time, so that they do not hold up the page or each other.
  function lateCovers() {
    var waiting = [];
    var found = document.querySelectorAll('[data-cover]');
    for (var i = 0; i < found.length; i++) waiting.push(found[i]);
    function show(cover) {
      cover.style.backgroundImage = 'url("' + cover.getAttribute('data-cover') + '")';
      cover.removeAttribute('data-cover');
    }
    function near() {
      var limit = window.innerHeight * 2;
      var left = [];
      for (var i = 0; i < waiting.length; i++) {
        var place = waiting[i].getBoundingClientRect();
        // They go down the page in order, so past the limit there is nothing to look for.
        if (place.top > limit) { left = left.concat(waiting.slice(i)); break; }
        if (place.bottom < -limit) left.push(waiting[i]);
        else show(waiting[i]);
      }
      waiting = left;
    }
    function few() {
      var some = waiting.splice(0, 6);
      for (var i = 0; i < some.length; i++) show(some[i]);
      if (waiting.length) setTimeout(few, 400);
    }
    if (window.addEventListener) {
      window.addEventListener('scroll', near, false);
      document.addEventListener('touchmove', near, false);
      window.addEventListener('load', function () { setTimeout(few, 400); }, false);
    } else few();
    near();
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

  // Sends the files one at a time, so the page can say how far it has got, and a lost
  // connection costs one file rather than all of them.
  function uploadPage() {
    var form = byId('upload');
    var input = byId('upload-files');
    var button = byId('upload-go');
    var note = byId('upload-note');
    if (!input.files || !window.FormData) return;
    var queue = [];
    var total = 0;
    var tally;
    var failed;
    var busy = false;

    function show(part) {
      var at = total - queue.length;
      note.innerHTML = 'Файл ' + at + ' з ' + total + ' · ' + Math.floor(part * 100) + '%<br>Не закривайте сторінку й не блокуйте екран.';
    }
    function finish() {
      busy = false;
      var parts = ['Додано: ' + (tally.added + tally.undated)];
      if (tally.existed) parts.push('уже були в папці: ' + tally.existed);
      if (tally.undated) parts.push('без дати, тож зі своєю назвою: ' + tally.undated);
      if (tally.refused) parts.push('не фото й не відео: ' + tally.refused);
      if (failed.length) parts.push('не вдалося: ' + failed.length);
      note.innerHTML = parts.join(', ') + '.';
      button.innerHTML = failed.length ? 'Спробувати ще раз' : 'Додати';
      queue = failed;
      if (!failed.length) input.value = '';
    }
    function send() {
      if (!queue.length) { finish(); return; }
      var file = queue.shift();
      var data = new FormData();
      // The server reads these in order, and the file has to be the last.
      var fields = form.getElementsByTagName('input');
      for (var i = 0; i < fields.length; i++) {
        if (fields[i].type === 'hidden' || fields[i].checked) data.append(fields[i].name, fields[i].value);
      }
      data.append('script', '1');
      data.append('file', file);
      var request = new XMLHttpRequest();
      // Safari on iOS 6 answers a repeated POST out of its cache.
      request.open('POST', '/upload?n=' + new Date().getTime() + '-' + queue.length, true);
      if (request.upload) request.upload.onprogress = function (event) {
        if (event.lengthComputable) show(event.loaded / event.total);
      };
      request.onreadystatechange = function () {
        if (request.readyState !== 4) return;
        // Signed out, or the page is from before the key changed: it has to be opened again.
        if (request.status === 401 || request.status === 403) { window.location.reload(); return; }
        var answer = request.status === 200 ? request.responseText : '';
        if (tally.hasOwnProperty(answer)) tally[answer]++;
        else failed.push(file);
        send();
      };
      show(0);
      request.send(data);
    }

    input.onchange = function () { queue = []; button.innerHTML = 'Додати'; };
    form.onsubmit = function () {
      if (busy) return false;
      // What failed the last time is waiting; otherwise it is what the field holds.
      if (!queue.length) for (var i = 0; i < input.files.length; i++) queue.push(input.files[i]);
      if (!queue.length) { note.innerHTML = 'Спершу виберіть фото чи відео.'; return false; }
      total = queue.length;
      tally = { added: 0, existed: 0, undated: 0, refused: 0 };
      failed = [];
      busy = true;
      button.innerHTML = 'Передаються…';
      send();
      return false;
    };
  }

  // One photo gives way to the next without opening a page: the neighbours are fetched while
  // this one is being looked at, and then only the form with everything in it is replaced.
  function photoPage() {
    var GAP = 20;
    var touch = 'ontouchstart' in window;
    var inPlace = !!(window.history && window.history.replaceState && document.addEventListener);
    var here = window.location.href;
    var kept = [];
    var backwards = false;
    var moving = false;
    var waitingFor = null;
    var form, stage, media, prev, next, isPhoto;

    function zoomed() { return window.innerWidth < document.documentElement.clientWidth - 1; }

    // Puts a picture in the middle of the screen, as large as it fits.
    function place(node, width, height, bars) {
      var room = Math.max(200, window.innerHeight);
      var scale = Math.min(document.documentElement.clientWidth / width, (room - bars) / height, 1);
      node.style.width = Math.floor(width * scale) + 'px';
      node.style.height = Math.floor(height * scale) + 'px';
      node.style.marginTop = Math.floor((room - Math.floor(height * scale)) / 2) + 'px';
      return room;
    }
    function fit() {
      var width = parseInt(media.getAttribute('data-w'), 10) || media.naturalWidth;
      var height = parseInt(media.getAttribute('data-h'), 10) || media.naturalHeight;
      if (!width || !height) return;
      // Zoomed in, the window is only a part of the page; the layout is already right.
      if (zoomed()) return;
      // The bars lie over a photo, but would cover a video's own controls.
      var room = place(media, width, height, isPhoto ? 0 : 90);
      stage.style.padding = '0';
      stage.style.height = room + 'px';
    }

    // ── Neighbours ──

    function formOf(node) {
      while (node && node.nodeName !== 'FORM') node = node.parentNode;
      return node;
    }
    // The page behind an arrow, on its way or here already. None for a video: that one is
    // opened as a page of its own, which old devices play more reliably.
    function fetched(link) {
      if (!inPlace || !isPhoto || !link || !link.getAttribute('data-img')) return null;
      for (var i = 0; i < kept.length; i++) if (kept[i].url === link.href) return kept[i];
      var entry = { url: link.href, form: null, failed: false };
      kept.push(entry);
      var request = new XMLHttpRequest();
      request.open('GET', entry.url + '&part=1', true);
      request.onreadystatechange = function () {
        if (request.readyState !== 4) return;
        var page = document.createElement('div');
        if (request.status === 200) page.innerHTML = request.responseText;
        var picture = byId('media', page);
        if (picture && picture.nodeName === 'IMG') {
          entry.form = formOf(picture);
          picture.onload = picture.onerror = ahead;
        } else {
          entry.failed = true;
          kept = without(entry);
        }
        if (waitingFor === entry) open(entry);
        else if (!entry.failed) ahead();
      };
      request.send(null);
      return entry;
    }
    function without(entry) {
      var left = [];
      for (var i = 0; i < kept.length; i++) if (kept[i] !== entry) left.push(kept[i]);
      return left;
    }
    // Fetches what is likely to be next, one picture at a time and only after the one on screen.
    function ahead() {
      if (!isPhoto || !media.complete || moving) return;
      var order = backwards ? [prev, next] : [next, prev];
      for (var i = 0; i < order.length; i++) {
        var entry = fetched(order[i]);
        if (entry && (!entry.form || !byId('media', entry.form).complete)) return;
      }
    }

    // ── From one to another ──

    // Replaces the entry in the history, so Back leaves the photo instead of retracing every one.
    function leave(url) {
      waitingFor = null;
      moving = false;
      window.location.replace(url);
    }
    function go(link) {
      if (!link) return;
      // Asked again while it is on its way: open it as a page, which at least shows that it loads.
      if (moving) { if (waitingFor) leave(waitingFor.url); return; }
      moving = true;
      step(link);
    }
    function step(link) {
      backwards = link === prev;
      // Only a new page takes the zoom off.
      var entry = zoomed() ? null : fetched(link);
      if (!entry) leave(link.href);
      else open(entry);
    }
    function open(entry) {
      if (entry.failed) { leave(entry.url); return; }
      waitingFor = entry.form ? null : entry;
      if (waitingFor) return;
      kept = without(entry);
      kept.push({ url: here, form: form, failed: false });
      form.parentNode.replaceChild(entry.form, form);
      still();
      here = entry.url;
      window.history.replaceState(null, '', here);
      if (window.navigator.standalone) keepPlace(here);
      take();
      document.title = media.alt;
      window.scrollTo(0, touch ? 1 : 0);
      // An old phone has no memory for more than the two neighbours.
      var near = [];
      for (var i = 0; i < kept.length; i++) {
        if ((prev && kept[i].url === prev.href) || (next && kept[i].url === next.href)) near.push(kept[i]);
      }
      kept = near;
      moving = false;
      ahead();
    }

    // ── Under the finger ──

    var beside = [];
    function shift(node, x, slowly) {
      node.style.webkitTransition = slowly ? '-webkit-transform .22s ease-out' : '';
      node.style.transition = slowly ? 'transform .22s ease-out' : '';
      node.style.webkitTransform = node.style.transform = x === null ? '' : 'translate3d(' + x + 'px,0,0)';
    }
    function across(side) { return side * (stage.clientWidth + GAP); }
    // The neighbour's picture, for as long as the finger moves.
    function peek(link, side) {
      if (!link.getAttribute('data-img')) return;
      for (var i = 0; i < beside.length; i++) if (beside[i].side === side) return;
      var picture = document.createElement('img');
      picture.className = 'peek';
      picture.onload = function () {
        place(picture, picture.naturalWidth, picture.naturalHeight, 0);
        picture.style.left = Math.floor((stage.clientWidth - parseInt(picture.style.width, 10)) / 2) + 'px';
        picture.style.visibility = 'visible';
      };
      picture.src = link.getAttribute('data-img');
      if (picture.complete && picture.naturalWidth) picture.onload();
      stage.appendChild(picture);
      beside.push({ side: side, picture: picture });
    }
    function drag(x, slowly) {
      shift(media, x, slowly);
      for (var i = 0; i < beside.length; i++) shift(beside[i].picture, x + across(beside[i].side), slowly);
    }
    // Everything back where it lies when nobody touches it.
    function still() {
      shift(media, null, false);
      for (var i = 0; i < beside.length; i++) beside[i].picture.parentNode.removeChild(beside[i].picture);
      beside = [];
    }

    var startX = 0, startY = 0, watching = false, sideways = false;
    function toward(x) { return x < 0 ? next : prev; }
    function touchStart(event) {
      if (!moving) still();
      // Zoomed in, a drag looks around the photo; two fingers are a pinch.
      watching = !moving && event.touches.length === 1 && !zoomed();
      sideways = false;
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    }
    function touchMove(event) {
      if (!watching) return;
      if (event.touches.length !== 1) { touchEnd(null); return; }
      var x = event.touches[0].clientX - startX;
      var y = Math.abs(event.touches[0].clientY - startY);
      if (!sideways) {
        if (Math.abs(x) > 10 && Math.abs(x) > y) sideways = true;
        else { if (y > 10) watching = false; return; }
      }
      event.preventDefault();
      if (toward(x)) peek(toward(x), x < 0 ? 1 : -1);
      // Past the last one it gives way, but unwillingly.
      drag(toward(x) ? x : x / 3, false);
    }
    // No event: the touch was taken away, by a call or a second finger.
    function touchEnd(event) {
      if (!watching) return;
      watching = false;
      if (!sideways) return;
      sideways = false;
      var x = event ? event.changedTouches[0].clientX - startX : 0;
      var link = Math.abs(x) >= 50 && toward(x);
      moving = true;
      drag(link ? across(x < 0 ? -1 : 1) : 0, true);
      setTimeout(function () {
        if (link) { step(link); return; }
        still();
        moving = false;
        ahead();
      }, 240);
    }

    // A photo made for the screen turns coarse when zoomed into, so the larger one takes over.
    function sharpen() {
      var full = media.getAttribute('data-full');
      if (!full || !zoomed()) return;
      var target = media;
      target.removeAttribute('data-full');
      var picture = new Image();
      picture.onload = function () { target.src = full; };
      picture.onerror = function () { target.setAttribute('data-full', full); };
      picture.src = full;
    }

    // ── The photo on screen ──

    // As in Photos: the bars go away by themselves, and a tap brings them back.
    var idle = null;
    function bare(on) {
      if (idle) clearTimeout(idle);
      setClass(document.body, 'bare', on);
      if (!on) idle = setTimeout(function () { if (window.pageYOffset < 60) bare(true); }, 5000);
    }
    function takeOver(link) {
      if (link) link.onclick = function () { go(link); return false; };
    }
    function take() {
      media = byId('media');
      stage = byId('stage');
      prev = byId('prev');
      next = byId('next');
      form = formOf(media);
      isPhoto = media.nodeName === 'IMG';
      takeOver(prev);
      takeOver(next);
      fit();
      media.onload = function () { fit(); ahead(); };
      if (!isPhoto) return;
      media.onerror = ahead;
      media.onclick = function () { bare(!hasClass(document.body, 'bare')); };
      // One that was here before has them already.
      if (stage.ontouch || !stage.addEventListener) return;
      stage.ontouch = true;
      stage.addEventListener('touchstart', touchStart, false);
      stage.addEventListener('touchmove', touchMove, false);
      stage.addEventListener('touchend', touchEnd, false);
      stage.addEventListener('touchcancel', function () { touchEnd(null); }, false);
    }

    take();
    window.onresize = fit;
    window.onorientationchange = fit;
    document.onkeydown = function (event) {
      if (event.keyCode === 37) go(prev);
      if (event.keyCode === 39) go(next);
    };
    if (isPhoto) {
      // Scrolled down to the details one needs the bars again.
      window.onscroll = function () { if (window.pageYOffset > 60) bare(false); };
      bare(false);
      // A double tap goes on zooming for a moment after the finger is gone.
      if (document.addEventListener) document.addEventListener('touchend', function () { setTimeout(sharpen, 400); }, false);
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

    window.onload = function () {
      if (isPhoto && inPlace) ahead();
      else if (next && next.getAttribute('data-img')) new Image().src = next.getAttribute('data-img');
      // On an old iPhone this scrolls the address bar out of sight.
      if (touch) setTimeout(function () {
        if (!window.pageYOffset) window.scrollTo(0, 1);
        fit();
      }, 50);
    };
  }
})();
