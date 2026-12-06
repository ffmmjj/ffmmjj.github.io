(function(){
  var slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
  var dots = Array.prototype.slice.call(document.querySelectorAll('#dots .dot'));
  var deck = document.getElementById('deck');
  var count = document.getElementById('count');
  var i = 0, n = slides.length;

  function show(k){
    i = Math.max(0, Math.min(n - 1, k));
    deck.style.transform = 'translateX(' + (-i * 100) + 'vw)';
    slides.forEach(function(s, x){
      var on = x === i;
      s.setAttribute('aria-hidden', on ? 'false' : 'true');
      s.classList.toggle('on', on);
    });
    dots.forEach(function(d, x){ d.classList.toggle('on', x === i); });
    count.textContent = (i + 1) + ' / ' + n;
    if (history.replaceState) history.replaceState(null, '', '#' + (i + 1));
  }

  document.addEventListener('keydown', function(ev){
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var k = ev.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === ' ' || k === 'PageDown'
        || k === 'j') { ev.preventDefault(); show(i + 1); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp'
        || k === 'k') { ev.preventDefault(); show(i - 1); }
    else if (k === 'Home' || k === 'g') { ev.preventDefault(); show(0); }
    else if (k === 'End' || k === 'G') { ev.preventDefault(); show(n - 1); }
    else if (k === 'f' || k === 'F') {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen();
      else document.exitFullscreen();
    }
    else if (k === 's' || k === 'S') { document.body.classList.toggle('nochrome'); }
  });

  // click a dot to jump; click right half of screen to advance
  dots.forEach(function(d){
    d.addEventListener('click', function(e){
      e.stopPropagation(); show(parseInt(d.dataset.goto, 10));
    });
  });
  document.addEventListener('click', function(ev){
    // Controls and the login button opt out of click-to-advance.
    if (ev.target.closest('#dots, [data-no-advance]')) return;
    show(ev.clientX > window.innerWidth * 0.5 ? i + 1 : i - 1);
  });

  // touch swipe
  var x0 = null;
  document.addEventListener('touchstart', function(e){
    x0 = e.touches[0].clientX;
  }, {passive: true});
  document.addEventListener('touchend', function(e){
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 45) show(dx < 0 ? i + 1 : i - 1);
    x0 = null;
  });

  // deep link: #3 opens slide 3
  var fromHash = parseInt((location.hash || '').replace('#', ''), 10);
  show(isNaN(fromHash) ? 0 : fromHash - 1);
  window.addEventListener('hashchange', function(){
    var v = parseInt((location.hash || '').replace('#', ''), 10);
    if (!isNaN(v)) show(v - 1);
  });
})();