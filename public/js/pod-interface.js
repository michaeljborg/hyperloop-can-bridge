// Pod interface: the control panel.
//
// For the real pod it connects through the server's WebSocket and the C CAN
// bridge (see docs/protocol.md). In simulator mode (see mode.js) the pod is
// simulated in the browser instead, and the header gets buttons that make it
// fail on purpose.

(function () {
  if (!qhMode.sim) {
    startPanel({ pod: createRealPod(), source: "pod-interface" });
    return;
  }

  const pod = window.qhSimPod; // created by sim-pod.js, running on every simulator page
  startPanel({ pod, source: "pod-interface" });

  const tools = document.createElement("div");
  tools.className = "sim";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Simulate a problem");
  tools.innerHTML = `
    <button class="sim__button" type="button" id="simLink" aria-pressed="false">Cut pod link</button>
    <button class="sim__button" type="button" id="simIgnore" aria-pressed="false">Ignore next command</button>`;
  document.getElementById("modeSwitch").before(tools);

  const linkButton = document.getElementById("simLink");
  const ignoreButton = document.getElementById("simIgnore");
  linkButton.setAttribute("aria-pressed", String(pod.controls.linkCut));
  ignoreButton.setAttribute("aria-pressed", String(pod.controls.ignoringNext));

  linkButton.addEventListener("click", () => {
    const on = linkButton.getAttribute("aria-pressed") !== "true";
    pod.controls.setLinkCut(on);
    linkButton.setAttribute("aria-pressed", String(on));
  });

  ignoreButton.addEventListener("click", () => {
    const on = ignoreButton.getAttribute("aria-pressed") !== "true";
    pod.controls.ignoreNextCommand(on);
    ignoreButton.setAttribute("aria-pressed", String(on));
  });
  pod.controls.onIgnoreUsed(() => ignoreButton.setAttribute("aria-pressed", "false"));
})();
