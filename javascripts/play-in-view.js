// Muted films play while they are on screen and rest when they are not.
(function () {
  if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var seen = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      var film = entry.target;
      if (entry.isIntersecting) {
        if (film.dataset.stopped) return;
        var started = film.play();
        if (started) started.catch(function () {});
      } else if (!film.paused) {
        film.dataset.resting = '1';
        film.pause();
      }
    });
  }, { threshold: 0.4 });
  document.querySelectorAll('video[data-play-in-view]').forEach(function (film) {
    // A film that the visitor paused stays paused.
    film.addEventListener('pause', function () {
      if (film.dataset.resting) delete film.dataset.resting;
      else film.dataset.stopped = '1';
    });
    film.addEventListener('play', function () { delete film.dataset.stopped; });
    seen.observe(film);
  });
}());
