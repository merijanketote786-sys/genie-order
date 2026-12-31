import { useEffect, useRef, useState } from "react";
import { mayReloadNow, TEST_BUILD, TEST_EMAIL, TEST_LINK_RE, TEST_NOTE, TEST_SITE } from "@/lib/test-site";

const SEEN_KEY = "hbpos-test-build";

/** Test website only: orange frame and label on every page, sign-in from the private link, and new builds that appear by themselves. */
export function TestSiteMark() {
  return TEST_SITE ? <TestSiteLive /> : null;
}

function TestSiteLive() {
  const [open, setOpen] = useState(false);
  const [newBuild, setNewBuild] = useState(false);
  const [message, setMessage] = useState("");
  const lastTouch = useRef(0);

  useEffect(() => {
    const secret = TEST_LINK_RE.exec(window.location.hash)?.[1];
    if (!secret) return;
    setMessage("Test website khul rahi hai…");
    void (async () => {
      const { supabase } = await import("@/integrations/supabase/client");
      const { error } = await supabase.auth.signInWithPassword({ email: TEST_EMAIL, password: secret });
      if (error) setMessage("Yeh link kaam nahi kar raha. Claude se naya link maangein.");
      else window.location.replace("/pos-dashboard");
    })().catch(() => setMessage("Internet check karein, phir link dobara kholein."));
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
          if (!tried && mayReloadNow(Date.now(), lastTouch.current, justReturned)) {
            sessionStorage.setItem(SEEN_KEY, live);
            window.location.reload();
          } else setNewBuild(true);
        }
      } catch { /* try again at the next check */ } finally { busy = false; }
    };
    const touched = () => { lastTouch.current = Date.now(); };
    const returned = () => void check(true);
    const timer = window.setInterval(() => void check(false), 5000);
    document.addEventListener("visibilitychange", returned);
    window.addEventListener("pointerdown", touched, true);
    window.addEventListener("keydown", touched, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", returned);
      window.removeEventListener("pointerdown", touched, true);
      window.removeEventListener("keydown", touched, true);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[2147483647] border-2 border-orange-500 print:hidden">
      <div className="absolute left-1/2 top-0 flex max-w-[80%] -translate-x-1/2 flex-col items-center">
        <button type="button" onClick={() => setOpen((o) => !o)} className="pointer-events-auto rounded-b-md bg-orange-500 px-3 text-[10px] font-bold leading-4 text-white">
          TEST WEBSITE
        </button>
        {newBuild ? (
          <button type="button" onClick={() => window.location.reload()} className="pointer-events-auto mt-1 rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-lg">
            Nayi tabdeeli aa gayi, dekhein
          </button>
        ) : null}
        {message ? <p role="status" className="mt-1 rounded-lg bg-orange-500 px-4 py-2 text-center text-sm font-semibold text-white shadow-lg">{message}</p> : null}
        {open && !message ? (
          <div className="pointer-events-auto mt-1 w-72 max-w-full rounded-lg border border-orange-500 bg-white p-3 text-sm text-slate-900 shadow-lg">
            <p className="font-semibold">Is waqt yahan yeh laga hai:</p>
            <p className="mt-1">{TEST_NOTE || "Asli website wali copy."}</p>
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
