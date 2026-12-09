/* ============================================================
   InferHearth website
   Change REPO once and every GitHub / download link follows.
   ============================================================ */

const REPO = "https://github.com/SkyeYu785/InferHearth";

function wireLinks() {
  document.querySelectorAll("[data-repo]").forEach((link) => {
    link.href = REPO;
  });

  document.querySelectorAll("[data-repo-path]").forEach((link) => {
    link.href = `${REPO}/${link.dataset.repoPath.replace(/^\/+/, "")}`;
  });

  document.querySelectorAll("[data-download]").forEach((link) => {
    link.href = `${REPO}/releases/latest`;
  });
}

function wireYear() {
  const year = String(new Date().getFullYear());
  document.querySelectorAll("[data-year]").forEach((node) => {
    node.textContent = year;
  });
}

function wireNav() {
  const header = document.getElementById("site-header");
  const toggle = document.getElementById("nav-toggle");
  if (!header || !toggle) return;

  const icon = toggle.querySelector("use");
  const isChinese = document.documentElement.lang.startsWith("zh");
  const openLabel = isChinese ? "打开菜单" : "Open menu";
  const closeLabel = isChinese ? "关闭菜单" : "Close menu";
  const setOpen = (open) => {
    header.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? closeLabel : openLabel);
    if (icon) icon.setAttribute("href", open ? "#i-close" : "#i-menu");
  };

  toggle.addEventListener("click", () => {
    setOpen(!header.classList.contains("open"));
  });

  header.querySelectorAll(".nav-links a").forEach((link) => {
    link.addEventListener("click", () => setOpen(false));
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth > 760) setOpen(false);
  });
}

function detectOs() {
  const ua = navigator.userAgent || "";
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macos";
  if (/Linux/i.test(ua)) return "linux";
  return "unknown";
}

function wireOsNote() {
  const note = document.getElementById("os-note");
  if (!note) return;

  const os = detectOs();
  if (os === "linux" || os === "unknown") {
    note.classList.add("visible");
  }

  // Both Windows and macOS builds are published from the same releases page.
  document.querySelectorAll("[data-download]").forEach((link) => {
    if (os === "macos") link.setAttribute("title", "Download the macOS Apple Silicon DMG");
    if (os === "windows") link.setAttribute("title", "Download the Windows x64 installer");
    if (os === "linux") link.setAttribute("title", "Linux build coming soon");
  });
}

const OS_KEY = "inferhearth:os";

function preferredOs() {
  try {
    const saved = localStorage.getItem(OS_KEY);
    if (saved === "windows" || saved === "macos") return saved;
  } catch (error) {
    // Ignore storage access failures and fall back to detection.
  }
  return detectOs() === "macos" ? "macos" : "windows";
}

function applyOs(os) {
  document.querySelectorAll("[data-os]").forEach((node) => {
    node.hidden = node.dataset.os !== os;
  });

  document.querySelectorAll("[data-os-option]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.osOption === os));
  });
}

function wireQuickStart() {
  const switcher = document.querySelector("[data-os-switch]");
  if (!switcher) return;

  switcher.addEventListener("click", (event) => {
    const button = event.target.closest("[data-os-option]");
    if (!button) return;

    const os = button.dataset.osOption;
    applyOs(os);
    try {
      localStorage.setItem(OS_KEY, os);
    } catch (error) {
      // A blocked storage write only costs persistence, not the switch itself.
    }
  });

  applyOs(preferredOs());
}

function wireReveal() {
  const items = document.querySelectorAll(".reveal");
  if (!items.length) return;

  if (!("IntersectionObserver" in window)) {
    items.forEach((item) => item.classList.add("in"));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("in");
        observer.unobserve(entry.target);
      });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
  );

  items.forEach((item) => observer.observe(item));
}

function wireSmoothAnchors() {
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener("click", (event) => {
      const id = link.getAttribute("href");
      if (!id || id === "#") return;
      const target = document.querySelector(id);
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      history.replaceState(null, "", id);
    });
  });
}

wireLinks();
wireYear();
wireNav();
wireOsNote();
wireQuickStart();
wireReveal();
wireSmoothAnchors();

window.__inferhearthReady = true;
