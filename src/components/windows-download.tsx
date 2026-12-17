import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import setup from "@/assets/hb-pos-windows-setup.exe.asset.json";
import { SHELL_UA } from "@/lib/pos-entry";
import { DownloadGuide } from "@/components/download-guide";

const SIZE_MB = Math.round(setup.size / (1024 * 1024));

type Props = {
  className?: string;
  wrapClassName?: string;
  infoClassName?: string;
  hideInApp?: boolean;
};

/** Public link to the HB POS Windows setup file. Not shown inside the Windows or Android app itself. */
export function WindowsDownloadButton({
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
      <a href={setup.url} download={setup.original_filename} className={className}>
        <Download className="size-4 shrink-0" />
        <span>Download for Windows</span>
        <span className="text-xs font-normal opacity-70">{SIZE_MB} MB</span>
      </a>
      <DownloadGuide kind="windows" className={infoClassName} />
    </div>
  );
}
