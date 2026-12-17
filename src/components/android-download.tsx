import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import apk from "@/assets/hb-pos-android.apk.asset.json";
import { SHELL_UA } from "@/lib/pos-entry";
import { DownloadGuide } from "@/components/download-guide";

const SIZE_MB = Math.round(apk.size / (1024 * 1024));

type Props = {
  className?: string;
  wrapClassName?: string;
  infoClassName?: string;
  hideInApp?: boolean;
};

/** Public link to the HB POS Android app file. Not shown inside the Windows or Android app itself. */
export function AndroidDownloadButton({
  className = "",
  wrapClassName = "",
  infoClassName = "",
  hideInApp = false,
}: Props) {
  const [show, setShow] = useState(!hideInApp);
  useEffect(() => {
    setShow(!SHELL_UA.test(navigator.userAgent));
  }, []);
  if (!show) return null;
  return (
    <div className={wrapClassName}>
      <a href={apk.url} download="HB-POS.apk" className={className}>
        <Download className="size-4 shrink-0" />
        <span>Download Android app</span>
        <span className="text-xs font-normal opacity-70">{SIZE_MB} MB</span>
      </a>
      <DownloadGuide kind="android" className={infoClassName} />
    </div>
  );
}
