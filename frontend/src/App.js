import { lazy, Suspense, useEffect, useState } from "react";
import Lenis from "lenis";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { AnimatePresence } from "framer-motion";
import axios from "axios";
import "@/App.css";
import { LanguageProvider } from "@/i18n";
import { API, CartProvider } from "@/shop";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import CartDrawer from "@/components/CartDrawer";
import LockScreen from "@/components/LockScreen";

const Landing = lazy(() => import("@/pages/Landing"));
const CollectionPage = lazy(() => import("@/pages/CollectionPage"));
const ProductPage = lazy(() => import("@/pages/ProductPage"));
const LookbookPage = lazy(() => import("@/pages/LookbookPage"));
const SocialsPage = lazy(() => import("@/pages/SocialsPage"));
const ContactPage = lazy(() => import("@/pages/ContactPage"));
const LegalPage = lazy(() => import("@/pages/LegalPage"));
const CheckoutPage = lazy(() => import("@/pages/CheckoutPage"));
const CheckoutReturnPage = lazy(() => import("@/pages/CheckoutReturnPage"));
const RunGamePage = lazy(() => import("@/components/RunGame").then((m) => ({ default: m.RunGamePage })));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (window.__lenis) window.__lenis.scrollTo(0, { immediate: true });
    else window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

// Legal pages stay readable while the site is locked (the lock screen links to the privacy policy).
function SiteLock({ locked, onUnlock }) {
  useEffect(() => {
    // Rubber-band overscroll on phones shows the page background behind the lock screen.
    document.documentElement.style.backgroundColor = locked ? "#FFE600" : "";
    if (!window.__lenis) return;
    if (locked) window.__lenis.stop();
    else window.__lenis.start();
  }, [locked]);

  return <AnimatePresence>{locked && <LockScreen onUnlock={onUnlock} />}</AnimatePresence>;
}

// The server decides whether the site is open. Until it answers, or when it can't be reached, the site stays locked.
const STATUS_POLL_MS = 30000;

function useSiteOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let timer;
    let alive = true;
    const check = async () => {
      try {
        const { data } = await axios.get(`${API}/site/status`);
        if (!alive) return;
        setOpen(!data.locked);
        if (!data.locked) return;
      } catch {
        if (!alive) return;
      }
      // Visitors waiting on the lock screen get the site as soon as it opens, without reloading.
      timer = setTimeout(check, STATUS_POLL_MS);
    };
    check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  return open;
}

// While locked the site isn't rendered at all, so there is nothing to scroll to behind the lock screen.
function Site({ unlocked, onUnlock }) {
  const { pathname } = useLocation();
  const open = useSiteOpen();
  const locked = !unlocked && !open && !pathname.startsWith("/legal/");

  // The giveaway game and its admin are full-screen pages of their own, open even while the shop is locked.
  const page = pathname.replace(/\/+$/, "");
  if (page === "/run" || page === "/admin") {
    return (
      <Suspense fallback={<div className="fixed inset-0 bg-[#111111]" />}>
        <RunGamePage admin={page === "/admin"} />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#E8E8E8] font-sans text-[#0D0D0D] antialiased">
      <div className="grain" aria-hidden="true" />
      <SiteLock locked={locked} onUnlock={onUnlock} />
      {!locked && (
        <>
          <Navbar />
          <Suspense fallback={<div className="min-h-screen" />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/collection" element={<CollectionPage />} />
              <Route path="/product/:handle" element={<ProductPage />} />
              <Route path="/lookbook" element={<LookbookPage />} />
              <Route path="/socials" element={<SocialsPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/legal/:slug" element={<LegalPage />} />
              <Route path="/checkout" element={<CheckoutPage />} />
              <Route path="/checkout/return" element={<CheckoutReturnPage />} />
              <Route path="*" element={<Landing />} />
            </Routes>
          </Suspense>
          <Footer />
          <CartDrawer />
        </>
      )}
      <Toaster
        position="bottom-center"
        toastOptions={{
          style: {
            background: "#0D0D0D",
            color: "#FAF9F6",
            border: "1px solid #FFE600",
            borderRadius: 0,
            fontFamily: '"Helvetica Now Display", "Helvetica Neue", Helvetica, Arial, sans-serif',
            fontSize: "12px",
            letterSpacing: "0.05em",
          },
        }}
      />
    </div>
  );
}

export default function App() {
  const [unlocked, setUnlocked] = useState(() => localStorage.getItem("wino_unlocked") === "1");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("lock") === "1") {
      localStorage.removeItem("wino_unlocked");
      setUnlocked(false);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    const lenis = new Lenis({ duration: 1.15, smoothWheel: true });
    window.__lenis = lenis;
    let raf;
    const loop = (time) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
      window.__lenis = null;
    };
  }, []);

  return (
    <LanguageProvider>
      <CartProvider>
        <BrowserRouter>
          <ScrollToTop />
          <Site unlocked={unlocked} onUnlock={() => setUnlocked(true)} />
        </BrowserRouter>
      </CartProvider>
    </LanguageProvider>
  );
}
