// Simulator: the same control panel, connected to a pod simulated in the
// browser. Nothing is sent to the server or the CAN bridge.

(function () {
  const pod = createSimPod();
  startPanel({ pod, source: "simulator" });

  // Header buttons that make the simulated pod fail on purpose
  const linkButton = document.getElementById("simLink");
  const ignoreButton = document.getElementById("simIgnore");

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
