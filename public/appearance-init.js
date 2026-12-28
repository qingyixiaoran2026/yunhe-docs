(function () {
  var STORAGE_KEY = "yunhe.appearance.v1";
  var accents = {
    blue: {
      primary: "#3370ff",
      hover: "#245bdb",
      active: "#1f53c7",
      bg: "#e8f0ff",
      border: "#b8ccff",
    },
    teal: {
      primary: "#0f9f8f",
      hover: "#0b8376",
      active: "#096d62",
      bg: "#e2f6f3",
      border: "#a9e0d8",
    },
    violet: {
      primary: "#7c5cff",
      hover: "#6848e6",
      active: "#593bc9",
      bg: "#f0ecff",
      border: "#d4c8ff",
    },
    orange: {
      primary: "#e66a2c",
      hover: "#c9571f",
      active: "#ad491a",
      bg: "#fff0e8",
      border: "#ffd1ba",
    },
    rose: {
      primary: "#d94b72",
      hover: "#bd3c60",
      active: "#a23150",
      bg: "#ffe8ee",
      border: "#ffc0cf",
    },
  };
  var defaults = {
    theme: "light",
    accent: "blue",
    glass: false,
    glassTransparency: 55,
    badge: "number",
  };

  function read() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!raw || typeof raw !== "object") return Object.assign({}, defaults);
      return {
        theme:
          raw.theme === "dark" || raw.theme === "system" ? raw.theme : "light",
        accent: accents[raw.accent] ? raw.accent : "blue",
        glass: Boolean(raw.glass),
        glassTransparency:
          typeof raw.glassTransparency === "number" &&
          Number.isFinite(raw.glassTransparency)
            ? Math.max(0, Math.min(100, Math.round(raw.glassTransparency)))
            : defaults.glassTransparency,
        badge: raw.badge === "dot" ? "dot" : "number",
      };
    } catch (_error) {
      return Object.assign({}, defaults);
    }
  }

  function apply() {
    var prefs = read();
    var root = document.documentElement;
    var dark =
      prefs.theme === "dark" ||
      (prefs.theme === "system" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.theme = dark ? "dark" : "light";
    root.dataset.themePreference = prefs.theme;
    root.dataset.glass = prefs.glass ? "on" : "off";
    root.dataset.badge = prefs.badge;
    root.style.setProperty(
      "--glass-surface-opacity",
      Math.round(94 - prefs.glassTransparency * 0.64) + "%"
    );
    root.style.setProperty(
      "--glass-highlight-opacity",
      (0.28 + (1 - prefs.glassTransparency / 100) * 0.34).toFixed(2)
    );
    var accent = accents[prefs.accent] || accents.blue;
    root.style.setProperty("--lark-primary", accent.primary);
    root.style.setProperty("--lark-primary-hover", accent.hover);
    root.style.setProperty("--lark-primary-active", accent.active);
    root.style.setProperty("--lark-primary-bg", accent.bg);
    root.style.setProperty("--lark-primary-border", accent.border);
    root.style.setProperty("--primary", accent.primary);
  }

  apply();
  window.addEventListener("storage", function (event) {
    if (event.key === STORAGE_KEY) apply();
  });
  window.addEventListener("yunhe:appearance-change", apply);
  if (window.matchMedia) {
    var media = window.matchMedia("(prefers-color-scheme: dark)");
    if (media.addEventListener) media.addEventListener("change", apply);
  }
})();
