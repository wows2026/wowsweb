import { useEffect, useRef, useState } from "react";
import { API } from "@/shop";

const GAME_DIR = "/run-game/";
const NAV_HEIGHT = 64;

// The button lives inside the game, styled like it: top right on the start screen, in the HUD while running.
const BUTTON_CSS =
  ".fsbtn{position:absolute;top:22px;right:20px;z-index:5;display:inline-flex;align-items:center;gap:7px;" +
  "font:800 11px var(--hn);letter-spacing:.08em;text-transform:uppercase;color:var(--w);background:rgba(255,255,255,.06);" +
  "border:1px solid var(--line);border-radius:999px;padding:8px 12px;cursor:pointer;-webkit-tap-highlight-color:transparent}" +
  ".fsbtn:active{transform:scale(.96)}.fsbtn svg{width:14px;height:14px}.hud .fsbtn{position:static}";
// In the section the frame takes the game's height, so the game must not size itself to the frame; only the run
// and the score card fill it (100vh inside the frame is the frame's height). In full screen the frame is the
// screen and the start screen scrolls inside it.
const SECTION_CSS =
  "html,body,.app{min-height:0!important}.screen.on{flex:none}#game.on{height:100vh}" +
  // html must clip, or body's overflow would pass to the frame's viewport, which never scrolls (scrolling="no").
  "html.fs{height:100%;overflow:hidden}" +
  "html.fs body{height:100%;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}" +
  "html.fs .app{min-height:100vh!important}";

const ICON_ENTER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICON_EXIT =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';

const nativeFullscreenEnabled = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const nativeFullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
function requestNativeFullscreen(el) {
  try {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    const result = req?.call(el, { navigationUI: "hide" });
    result?.catch?.(() => {});
  } catch {
    // Phones without element full screen (iPhone) keep the in-page full screen.
  }
}
function exitNativeFullscreen() {
  if (!nativeFullscreenElement()) return;
  try {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    const result = exit?.call(document);
    result?.catch?.(() => {});
  } catch {
    // already left
  }
}

// Adds the full-screen button to the game document; place() moves it to the right spot for the current screen.
function fullscreenButton(doc, onToggle) {
  const style = doc.createElement("style");
  style.textContent = BUTTON_CSS;
  doc.head.appendChild(style);
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "fsbtn";
  btn.setAttribute("data-testid", "run-fullscreen");
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  });
  // A tap on the button must not also make the runner jump.
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  const place = (isFs) => {
    btn.innerHTML = `${isFs ? ICON_EXIT : ICON_ENTER}<span>${isFs ? "Exit full screen" : "Full screen"}</span>`;
    btn.setAttribute("aria-label", isFs ? "Exit full screen" : "Full screen");
    const hud = doc.querySelector("#game.on .hud");
    if (hud) {
      if (btn.parentNode !== hud) hud.insertBefore(btn, hud.querySelector(".m"));
    } else if (btn.parentNode !== doc.getElementById("app")) {
      doc.getElementById("app").appendChild(btn);
    }
    // The score card has its own buttons and fills the screen; the admin has no use for it.
    btn.style.display = doc.querySelector("#result.on, #admin.on") ? "none" : "";
  };
  return place;
}

// The giveaway game is a self-contained page in public/run-game. Like Origin Story it is read as text and passed
// through srcDoc (same origin), with RUN_EMBED telling it to save scores to this site's backend.
//   mode "section": on the landing page, sized to its content; while playing it fills the screen below the navbar.
//   mode "page": the game alone on /run.   mode "admin": the leaderboard on /admin.
function useGameHtml(mode) {
  const [html, setHtml] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch(`${GAME_DIR}index.html`)
      .then((r) => r.text())
      .then((text) => {
        // A host's SPA fallback answers with the shop itself, which must not end up inside the frame.
        if (!alive || !text.includes('id="playBtn"')) return;
        const embed = JSON.stringify({ api: `${API}/run`, admin: mode === "admin" });
        const css = mode === "section" ? `<style>${SECTION_CSS}</style>` : "";
        setHtml(text.replace("<head>", `<head><base href="${GAME_DIR}"><script>window.RUN_EMBED=${embed}</script>${css}`));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mode]);
  return html;
}

export function RunGamePage({ admin = false }) {
  const html = useGameHtml(admin ? "admin" : "page");
  const box = useRef(null);
  const cleanup = useRef(null);

  useEffect(() => {
    document.documentElement.style.backgroundColor = "#111111";
    return () => {
      document.documentElement.style.backgroundColor = "";
      cleanup.current?.();
    };
  }, []);

  // The page already fills the window; the button switches the browser to full screen where it can do that.
  const onLoad = (e) => {
    cleanup.current?.();
    const doc = e.target.contentDocument;
    if (admin || !nativeFullscreenEnabled() || !doc?.getElementById("app")) return;
    const isFs = () => !!nativeFullscreenElement();
    const place = fullscreenButton(doc, () => (isFs() ? exitNativeFullscreen() : requestNativeFullscreen(box.current)));
    const update = () => place(isFs());
    const screens = new MutationObserver(update);
    screens.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);
    update();
    cleanup.current = () => {
      screens.disconnect();
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
    };
  };

  return (
    <div ref={box} className="fixed inset-0 bg-[#111111]">
      {html && (
        <iframe
          title={admin ? "WINORWINS RUN admin" : "WINORWINS RUN"}
          srcDoc={html}
          onLoad={onLoad}
          allow="fullscreen"
          className="block h-full w-full border-0"
          data-testid={admin ? "run-admin" : "run-page"}
        />
      )}
    </div>
  );
}

export default function RunGameSection() {
  const html = useGameHtml("section");
  const section = useRef(null);
  const frame = useRef(null);
  const cleanup = useRef(null);
  const controls = useRef(null);
  // Close to the real height, so the page doesn't jump when the frame loads.
  const [height, setHeight] = useState(() => (window.innerWidth < 640 ? 2150 : 2060));
  // Full screen covers the whole page (navbar included) on every device; where the browser allows it,
  // it also switches the browser itself to full screen.
  const [fs, setFs] = useState(false);
  const fsRef = useRef(false);

  useEffect(() => () => cleanup.current?.(), []);

  useEffect(() => {
    fsRef.current = fs;
    const root = document.documentElement;
    if (fs) {
      window.__lenis?.stop();
      root.style.overflow = "hidden";
    }
    controls.current?.fsChanged(fs);
    if (!fs) return undefined;
    return () => {
      root.style.overflow = "";
      window.__lenis?.start();
    };
  }, [fs]);

  const onLoad = (e) => {
    cleanup.current?.();
    const doc = e.target.contentDocument;
    const app = doc?.getElementById("app");
    if (!app) return;

    // The run, the score card and the rules fill the screen; the start and end screens are as tall as their content.
    const fullScreen = () => !!doc.querySelector("#game.on, #result.on, .modal.on");
    let wasFull = false;
    let wasRunning = false;
    const scrollPage = (top) => {
      if (Math.abs(top - window.scrollY) < 1) return;
      if (window.__lenis) {
        // Lenis measures the page lazily; the frame may have just changed its height.
        window.__lenis.resize?.();
        window.__lenis.scrollTo(top, { immediate: true, force: true });
      } else window.scrollTo(0, top);
    };
    // The game's top, or the page right below the game, just under the navbar.
    const align = () => scrollPage(frame.current.getBoundingClientRect().top + window.scrollY - NAV_HEIGHT);
    const alignBelow = () => scrollPage(frame.current.getBoundingClientRect().bottom + window.scrollY - NAV_HEIGHT);
    let leaveDown = false;

    const enter = () => {
      if (fsRef.current) return;
      setFs(true);
      requestNativeFullscreen(section.current);
    };
    const exit = (down = false) => {
      if (!fsRef.current) return;
      leaveDown = down;
      exitNativeFullscreen();
      setFs(false);
    };
    const place = fullscreenButton(doc, () => (fsRef.current ? exit() : enter()));

    const update = () => {
      const running = !!doc.querySelector("#game.on");
      place(fsRef.current);
      if (fsRef.current) {
        wasRunning = running;
        return;
      }
      const full = fullScreen();
      if (full) {
        setHeight(window.innerHeight - NAV_HEIGHT);
        // Every run starts with the game lined up under the navbar, even if the page was scrolled on the score card.
        if (!wasFull || (running && !wasRunning)) align();
      } else {
        setHeight(Math.ceil(app.getBoundingClientRect().height));
      }
      wasFull = full;
      wasRunning = running;
    };

    controls.current = {
      fsChanged: (isFs) => {
        doc.documentElement.classList.toggle("fs", isFs);
        if (isFs) {
          update();
          return;
        }
        // Back on the page: the game stays where the player is looking, or the page goes on below it
        // when full screen was left by scrolling past the end.
        wasFull = false;
        update();
        const down = leaveDown;
        leaveDown = false;
        // Wait until the frame is back in the page at its own height.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (down) alignBelow();
            else if (!fullScreen()) align();
          }),
        );
      },
    };

    const resizes = new ResizeObserver(update);
    resizes.observe(app);
    const screens = new MutationObserver(update);
    screens.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", update);
    update();
    // Images loading higher up the page would push a run out of view; it stays put while running.
    const page = new ResizeObserver(() => {
      if (!fsRef.current && doc.querySelector("#game.on")) align();
    });
    page.observe(document.body);

    // Leaving the browser's full screen (Esc, back gesture) leaves the in-page one too.
    const onNativeChange = () => {
      if (!nativeFullscreenElement() && fsRef.current) setFs(false);
    };
    document.addEventListener("fullscreenchange", onNativeChange);
    document.addEventListener("webkitfullscreenchange", onNativeChange);
    // Esc leaves the in-page full screen; the game's own Esc closes the rules first.
    const onKey = (ev) => {
      if (ev.key === "Escape" && fsRef.current && !doc.querySelector(".modal.on")) exit();
    };
    doc.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", onKey);

    // In full screen the start and end screens scroll inside the game. Scrolling on past the end leaves
    // full screen and carries on down the page; while running or on the score card nothing scrolls.
    const scrollable = () => fsRef.current && !doc.querySelector("#game.on, #result.on, .modal.on");
    const atEnd = () => doc.body.scrollTop + doc.body.clientHeight >= doc.body.scrollHeight - 2;
    let pushed = 0;
    let touchY = null;
    const onTouchStart = (ev) => {
      touchY = scrollable() && atEnd() ? ev.touches[0].clientY : null;
    };
    const onTouchMove = (ev) => {
      if (touchY === null) return;
      if (touchY - ev.touches[0].clientY > 90) {
        touchY = null;
        exit(true);
      }
    };

    // Wheel events inside an iframe never reach Lenis; pass them on, except while running (the page must stay put).
    const onWheel = (ev) => {
      if (fsRef.current) {
        if (!scrollable() || ev.deltaY <= 0 || !atEnd()) pushed = 0;
        else if ((pushed += ev.deltaY) > 250) {
          pushed = 0;
          exit(true);
        }
        return;
      }
      // The rules scroll inside their own box.
      if (doc.querySelector(".modal.on")) return;
      if (ev.ctrlKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      ev.preventDefault();
      if (doc.querySelector("#game.on")) return;
      window.dispatchEvent(
        new WheelEvent("wheel", {
          deltaX: ev.deltaX,
          deltaY: ev.deltaY,
          deltaMode: ev.deltaMode,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    doc.addEventListener("wheel", onWheel, { passive: false });
    doc.addEventListener("touchstart", onTouchStart, { passive: true });
    doc.addEventListener("touchmove", onTouchMove, { passive: true });

    cleanup.current = () => {
      resizes.disconnect();
      screens.disconnect();
      page.disconnect();
      controls.current = null;
      window.removeEventListener("resize", update);
      document.removeEventListener("fullscreenchange", onNativeChange);
      document.removeEventListener("webkitfullscreenchange", onNativeChange);
      doc.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", onKey);
      doc.removeEventListener("wheel", onWheel);
      doc.removeEventListener("touchstart", onTouchStart);
      doc.removeEventListener("touchmove", onTouchMove);
    };
  };

  if (!html) return <div id="run" style={{ height }} className="bg-[#111111]" data-testid="run-loading" />;

  return (
    <section
      id="run"
      ref={section}
      className={fs ? "fixed inset-0 z-[100] h-[100dvh] bg-[#111111]" : "bg-[#111111]"}
      data-testid="run-section"
    >
      <iframe
        ref={frame}
        title="WINORWINS RUN"
        srcDoc={html}
        onLoad={onLoad}
        scrolling="no"
        allow="fullscreen"
        style={{ height: fs ? "100%" : height }}
        className="block w-full border-0"
        data-testid="run-game"
      />
    </section>
  );
}
