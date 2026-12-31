/** Offline build: no server, so no Google Drive backup. */
import type { DriveSchedule } from "@/lib/drive-backup.functions";
export type { DriveSchedule };
const no = async (): Promise<never> => { throw new Error("Google Drive backup is available in the online app"); };
export async function getDriveBackup() { return { ready: false, email: null as string | null, needsReconnect: false, schedule: null as DriveSchedule | null, nextRunAt: null as string | null, lastOkAt: null as string | null, lastError: null as string | null }; }
export const startDriveConnect = no, saveDriveSchedule = no, runDriveBackupNow = no, disconnectDrive = no;
