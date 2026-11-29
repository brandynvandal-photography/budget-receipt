
if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("sw.js").then(function (reg) {
      function offerUpdate(worker) {
        if (document.querySelector(".sw-update")) return;
        var bar = document.createElement("div");
        bar.className = "sw-update";
        var span = document.createElement("span");
        span.textContent = "New version ready";
        var btn = document.createElement("button");
        btn.textContent = "Refresh";
        btn.onclick = function () { worker.postMessage("SKIP_WAITING"); };
        bar.appendChild(span);
        bar.appendChild(btn);
        document.body.appendChild(bar);
      }
      reg.addEventListener("updatefound", function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", function () {
          if (nw.state === "installed" && navigator.serviceWorker.controller) offerUpdate(nw);
        });
      });
    }).catch(function () {});
    var reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    });
  });
}
