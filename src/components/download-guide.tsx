import { Info } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type Step = { title: string; text: string };
type Guide = { label: string; title: string; intro: string; need: string[]; steps: Step[]; notes: string[] };

const GUIDES: Record<"android" | "windows", Guide> = {
  android: {
    label: "How to install the Android app",
    title: "Install HB POS on Android",
    intro: "Follow these steps on your Android phone or tablet. It takes about two minutes.",
    need: [
      "An Android phone or tablet with a working internet connection.",
      "About 150 MB of free storage.",
      "Your HB POS email or mobile number and password.",
    ],
    steps: [
      { title: "Download the file", text: "Tap \"Download Android app\". The file HB-POS.apk is saved to your Downloads folder. If Chrome shows \"File might be harmful\", tap \"Download anyway\" — this warning appears for every app that does not come from the Play Store." },
      { title: "Open the downloaded file", text: "Tap the download notification, or open the Files (My Files) app → Downloads and tap HB-POS.apk." },
      { title: "Allow installation", text: "If the phone says it is not allowed to install unknown apps from this source, tap \"Settings\", turn on \"Allow from this source\", then press Back. You only do this once." },
      { title: "Install", text: "Tap \"Install\" and wait a few seconds. If Google Play Protect asks about the app, tap \"More details\" → \"Install anyway\"." },
      { title: "Open HB POS", text: "Tap \"Open\", or find the HB POS icon on your home screen or in the app list." },
      { title: "Sign in", text: "Enter your email or mobile number and password. Use the same account as on the website — your bills, stock, parties and reports are the same everywhere. \"Continue with Google\" does not work inside the app, so sign in with email or mobile number." },
      { title: "Allow the camera", text: "When the app asks for camera permission, tap \"Allow\". The camera is used only to scan product barcodes." },
      { title: "Set up printing", text: "Add your printer to the phone first (Settings → Connected devices → Printing, or the printer maker's own app). Then open any bill in HB POS and tap Print to choose that printer." },
    ],
    notes: [
      "The app needs internet to sign in and to save bills.",
      "New features arrive on their own. If you do not see a change, close the app completely and open it again.",
      "To remove the app, press and hold the HB POS icon and choose Uninstall. Your data stays safe in your account.",
      "If we announce a new app file, download it here and install it over the old one — you stay signed in.",
    ],
  },
  windows: {
    label: "How to install the Windows software",
    title: "Install HB POS on Windows",
    intro: "Follow these steps on your computer. It takes about three minutes.",
    need: [
      "A 64-bit Windows 10 or Windows 11 computer with a working internet connection.",
      "About 500 MB of free disk space.",
      "Your HB POS email or mobile number and password.",
    ],
    steps: [
      { title: "Download the setup file", text: "Click \"Download for Windows\". The file HBPOS-Setup-1.0.0-x64.exe is saved to your Downloads folder. If the browser says the file \"isn't commonly downloaded\", click the three dots (…) next to it and choose \"Keep\" → \"Keep anyway\"." },
      { title: "Run the setup", text: "Open the Downloads folder and double-click HBPOS-Setup-1.0.0-x64.exe." },
      { title: "Pass the Windows warning", text: "If a blue box says \"Windows protected your PC\", click \"More info\" and then \"Run anyway\". This box appears because the setup is not registered with Microsoft; it is not an error." },
      { title: "Choose who it is for", text: "If setup asks who to install for, keep \"Only for me\" and click \"Next\"." },
      { title: "Choose the folder and install", text: "Keep the suggested folder, click \"Install\" and wait until it finishes. Then click \"Finish\"." },
      { title: "Open HB POS", text: "Double-click the HB POS icon on your Desktop, or find HB POS in the Start menu." },
      { title: "Sign in", text: "Enter your email or mobile number and password. Use the same account as on the website — your bills, stock, parties and reports are the same everywhere." },
      { title: "Set up printing", text: "Install your receipt or A4 printer in Windows first (Settings → Bluetooth & devices → Printers & scanners) and print a Windows test page. Then open any bill in HB POS and press Print, or use the Print menu (Ctrl + P), and choose that printer." },
      { title: "Connect a barcode scanner", text: "Plug in a USB barcode scanner. It works like a keyboard: click the item box on the billing screen and scan." },
    ],
    notes: [
      "The software needs internet to sign in and to save bills.",
      "New features arrive on their own. If you do not see a change, choose File → Refresh POS, or close and open the software again.",
      "\"File → Check for Updates\" may say that private desktop updates are not connected. That is normal and can be closed with OK.",
      "To remove the software, open Windows Settings → Apps → Installed apps → HB POS → Uninstall. Your data stays safe in your account.",
      "If we announce a new setup file, download it here and run it — it replaces the old version.",
    ],
  },
};

/** Round "i" button that opens the full download, install and setup steps for one app. */
export function DownloadGuide({ kind, className = "" }: { kind: "android" | "windows"; className?: string }) {
  const g = GUIDES[kind];
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" aria-label={g.label} title={g.label} className={className}>
          <Info className="size-5" />
        </button>
      </DialogTrigger>
      <DialogContent className="text-left text-foreground">
        <DialogHeader className="pr-10 text-left">
          <DialogTitle>{g.title}</DialogTitle>
          <DialogDescription>{g.intro}</DialogDescription>
        </DialogHeader>
        <section>
          <h3 className="text-sm font-semibold">Before you start</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {g.need.map((n) => <li key={n}>{n}</li>)}
          </ul>
        </section>
        <section>
          <h3 className="text-sm font-semibold">Steps</h3>
          <ol className="mt-2 space-y-3">
            {g.steps.map((s, i) => (
              <li key={s.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
                <span className="grid size-7 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
                <div>
                  <p className="text-sm font-semibold">{s.title}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h3 className="text-sm font-semibold">Good to know</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {g.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        </section>
      </DialogContent>
    </Dialog>
  );
}
