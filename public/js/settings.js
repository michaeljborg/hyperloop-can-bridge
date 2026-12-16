// Settings: edit the upper limits the pod interface warns against.
// Each change is saved straight away (see limits.js) and noted in Logs.

(function () {
  const form = document.getElementById("thresholds");
  const status = document.getElementById("settingsStatus");
  const reset = document.getElementById("resetLimits");
  const inputs = [...form.querySelectorAll("input[name]")];

  function fill(limits) {
    for (const input of inputs) input.value = limits[input.name];
  }

  function say(text) {
    status.textContent = text;
  }

  form.addEventListener("submit", (e) => e.preventDefault());

  form.addEventListener("change", (e) => {
    const input = e.target;
    const key = input.name;
    const limits = qhLimits.load();
    const [label, unit] = qhLimits.LABELS[key];
    const value = Number(input.value);

    if (input.value.trim() === "" || !Number.isFinite(value) || value <= 0) {
      input.value = limits[key];
      say(`${label} must be a number above 0. Kept ${limits[key]} ${unit}.`);
      return;
    }
    if (value === limits[key]) return;

    const before = limits[key];
    limits[key] = value;
    qhLog.add("INFO", "settings", `${label} limit changed from ${before} to ${value} ${unit}`);
    qhLimits.save(limits);
    say(`Saved: ${label} ${value} ${unit}`);
  });

  reset.addEventListener("click", () => {
    qhLog.add("INFO", "settings", "Limits reset to defaults");
    qhLimits.save({ ...qhLimits.DEFAULTS });
    fill(qhLimits.DEFAULTS);
    say("Limits reset to defaults");
  });

  qhLimits.subscribe(fill);
  fill(qhLimits.load());
})();
