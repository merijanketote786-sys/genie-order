import { TEST_SITE } from "@/lib/test-site";

/** Orange frame and label, so the test website is never mistaken for the real shop. Lets every tap through. */
export function TestSiteMark() {
  if (!TEST_SITE) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[2147483647] border-2 border-orange-500 print:hidden">
      <span className="absolute left-1/2 top-0 -translate-x-1/2 rounded-b-md bg-orange-500 px-2 text-[10px] font-bold leading-4 text-white">TEST WEBSITE</span>
    </div>
  );
}
