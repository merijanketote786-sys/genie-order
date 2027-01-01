import { createFileRoute, redirect } from "@tanstack/react-router";

/** The old Workspace labels address opens POS Labels. */
export const Route = createFileRoute("/_authenticated/labels")({
  beforeLoad: () => { throw redirect({ to: "/pos-labels", replace: true }); },
});
