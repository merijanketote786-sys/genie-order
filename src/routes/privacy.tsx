import { LegalPage } from "@/components/legal-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: "Privacy policy — HB POS" }, { name: "description", content: "What HB POS stores, and how it uses Google Drive." }] }),
  component: () => <LegalPage title="Privacy policy" updated="31 December 2026" sections={[
    ["What we store", "HB POS stores what a shop and its staff enter: sign-in details, items, customers, suppliers, bills, payments, accounts, staff attendance and settings. It is used to run the shop's own HB POS account."],
    ["Who can see it", "Each shop's data is kept separate. The shop's admin decides which staff can sign in and what they can see. HB POS runs on Supabase (database) and Cloudflare (website), which store and carry the data for us."],
    ["Google Drive backup", "This is optional. If a shop's admin connects Google Drive, HB POS saves backup files of that shop's data in that Drive. HB POS can see and change only the files and the folder it created itself, never other files in the Drive. It reads the Google account's e-mail address to show which Drive is connected. Old backup files are moved to the Drive bin according to the number the shop chooses to keep."],
    ["How Google data is protected and used", "The key that Google gives us for the connection is stored encrypted on our server. Data received from Google is used only for this backup feature. It is not sold, not used for advertising, and not shared with others. HB POS's use of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements."],
    ["Stopping and deleting", "The admin can press Disconnect in Settings > Backup & Data at any time. The saved Google connection is then deleted from HB POS. Backup files stay in the shop's Drive until the shop deletes them. Access can also be removed at myaccount.google.com/permissions. To have a shop's HB POS data deleted, contact us."],
  ]} />,
});
