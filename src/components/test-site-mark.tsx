import { useEffect, useRef, useState } from "react";
import { mayReloadNow, REAL_DATA, TEST_BUILD, TEST_NOTE, TEST_SITE } from "@/lib/test-site";

const SEEN_KEY = "hbpos-test-build";

/** Preview website only: orange frame and label on every page, and new builds that appear by themselves. */
export function TestSiteMark() {
  return TEST_SITE ? <TestSiteLive /> : null;
}

function TestSiteLive() {
  const [open, setOpen] = useState(false);
  const [newBuild, setNewBuild] = useState(false);
  const lastTouch = useRef(0);
  const typedOn = useRef("");

  // The preview opens in the app (or its sign-in page), not on the public home page.
  useEffect(() => {
    if (window.location.pathname === "/" && !window.location.search.includes("home")) window.location.replace("/pos-dashboard");
  }, []);

  useEffect(() => {
    try {
      const seen = localStorage.getItem(SEEN_KEY);
      localStorage.setItem(SEEN_KEY, TEST_BUILD);
      if (seen && seen !== TEST_BUILD) setOpen(true);
    } catch { /* storage blocked */ }
  }, []);

  useEffect(() => {
    let busy = false;
    const check = async (justReturned: boolean) => {
      if (busy || document.visibilityState !== "visible" || !navigator.onLine) return;
      busy = true;
      try {
        const res = await fetch(`/test-version.json?t=${Date.now()}`, { cache: "no-store" });
        const live = res.ok ? ((await res.json()) as { build?: string }).build : undefined;
        if (live && live !== TEST_BUILD) {
          // Reload by itself once per build, so an old copy served for a moment can never cause a reload loop.
          const tried = sessionStorage.getItem(SEEN_KEY) === live;
          if (!tried && mayReloadNow({ now: Date.now(), lastTouch: lastTouch.current, justReturned, typed: typedOn.current === window.location.pathname })) {
            sessionStorage.setItem(SEEN_KEY, live);
            window.location.reload();
          } else setNewBuild(true);
        }
      } catch { /* try again at the next check */ } finally { busy = false; }
    };
    const touched = () => { lastTouch.current = Date.now(); };
    const input = () => { typedOn.current = window.location.pathname; };
    const returned = () => void check(true);
    const timer = window.setInterval(() => void check(false), 5000);
    document.addEventListener("visibilitychange", returned);
    window.addEventListener("pointerdown", touched, true);
    window.addEventListener("keydown", touched, true);
    window.addEventListener("input", input, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", returned);
      window.removeEventListener("pointerdown", touched, true);
      window.removeEventListener("keydown", touched, true);
      window.removeEventListener("input", input, true);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[2147483647] border-2 border-orange-500 print:hidden">
      <div className="absolute left-1/2 top-0 flex max-w-[80%] -translate-x-1/2 flex-col items-center">
        <button type="button" onClick={() => setOpen((o) => !o)} className="pointer-events-auto rounded-b-md bg-orange-500 px-3 text-[10px] font-bold leading-4 text-white">
          {REAL_DATA ? "PREVIEW · ASLI DATA" : "TEST WEBSITE"}
        </button>
        {newBuild ? (
          <button type="button" onClick={() => window.location.reload()} className="pointer-events-auto mt-1 rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-lg">
            Nayi tabdeeli aa gayi, dekhein
          </button>
        ) : null}
        {open ? (
          <div className="pointer-events-auto mt-1 w-72 max-w-full rounded-lg border border-orange-500 bg-white p-3 text-sm text-slate-900 shadow-lg">
            <p className="font-semibold">Is waqt yahan yeh laga hai:</p>
            <p className="mt-1">{TEST_NOTE || "Asli website wali copy."}</p>
            {REAL_DATA ? <p className="mt-1 text-xs text-slate-600">Yahan jo bill ya tabdeeli save karenge, woh asli hisaab mein bhi jayegi.</p> : null}
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => setOpen(false)} className="min-h-10 flex-1 rounded-md bg-orange-500 px-3 font-semibold text-white">Theek hai</button>
              <button type="button" onClick={() => window.location.reload()} className="min-h-10 flex-1 rounded-md border border-slate-300 px-3 font-semibold">Dobara kholein</button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
