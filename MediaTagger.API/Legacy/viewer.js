// Runs in Safari on iOS 6, so it stays within ES3. The page works without it: this only
// fits the picture to the screen, adds swipes, and fetches the next picture early.
(function () {
  var media = document.getElementById('media');
  if (!media) return;
  var prev = document.getElementById('prev');
  var next = document.getElementById('next');
  var isPhoto = media.nodeName === 'IMG';

  function fit() {
    var width = parseInt(media.getAttribute('data-w'), 10) || media.naturalWidth;
    var height = parseInt(media.getAttribute('data-h'), 10) || media.naturalHeight;
    if (!width || !height) return;
    var roomX = document.documentElement.clientWidth;
    // The address bar takes most of a phone held sideways; the picture may be a little taller than that.
    var roomY = Math.max(200, window.innerHeight - document.getElementById('bar').offsetHeight);
    var scale = Math.min(roomX / width, roomY / height, 1);
    media.style.width = Math.floor(width * scale) + 'px';
    media.style.height = Math.floor(height * scale) + 'px';
  }

  // Replaces the entry in the history, so Back leaves the picture instead of retracing every one.
  function go(link) {
    if (link) window.location.replace(link.href);
  }
  function takeOver(link) {
    if (!link) return;
    link.onclick = function () { go(link); return false; };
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

  if (isPhoto && media.addEventListener) {
    var startX = 0, startY = 0, swiping = false;
    media.addEventListener('touchstart', function (event) {
      // Zoomed in, a drag looks around the picture; two fingers are a pinch.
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

  var ahead = next && next.getAttribute('data-img');
  if (ahead) {
    window.onload = function () { new Image().src = ahead; };
  }
})();
