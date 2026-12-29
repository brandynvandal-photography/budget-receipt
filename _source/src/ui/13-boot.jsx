// Tint the strip behind the clock only once something has scrolled under it.
addEventListener(
  "scroll",
  function () {
    document.documentElement.toggleAttribute("data-scrolled", window.scrollY > 6);
  },
  { passive: true },
);
var __booted = false;
function __bootMount() {
  if (__booted) return;
  __booted = true;
  ReactDOM.createRoot(document.getElementById("root")).render(
    <Boundary>
      <App />
    </Boundary>,
  );
  var lift = function () {
    var el = document.getElementById("boot-splash");
    if (!el) return;
    el.style.transition = "opacity .28s ease";
    el.style.opacity = "0";
    setTimeout(function () {
      el && el.remove();
    }, 300);
  };
  requestAnimationFrame(function () {
    requestAnimationFrame(lift);
  });
  setTimeout(lift, 4000);
}
// Let the static branded splash paint first (killing the cold-launch black
// screen + WebKit unpainted-view blank), THEN run the heavy first render.
// Two RAFs order it after paint; a setTimeout guarantees the mount even when
// RAF is throttled (hidden/backgrounded launch), whichever fires first wins.
requestAnimationFrame(function () {
  requestAnimationFrame(__bootMount);
});
setTimeout(__bootMount, 250);
