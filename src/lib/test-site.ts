/**
 * True only on the test website (Worker hb-pos-test, build variable VITE_TEST_SITE=1): made-up data on the staging database.
 * It shows a TEST mark on every page and keeps the server from contacting couriers or ConfirmFlow.
 */
export const TEST_SITE = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {})["VITE_TEST_SITE"] === "1";
