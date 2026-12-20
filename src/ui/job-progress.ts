import type { DownloadJobState } from "@/domain/queue";
import { i18n } from "@/i18n/index";
import { palette } from "@/ui/theme";

/** The label shown for a job's current state. */
export function jobStatusLabel(state: DownloadJobState): string {
  switch (state.status) {
    case "pending":
      return i18n.t("jobStatus.pending");
    case "resolving-formats":
      return i18n.t("jobStatus.resolvingFormats");
    case "downloading":
      return i18n.t("jobStatus.downloading");
    case "converting":
      return state.mode === "remux"
        ? i18n.t("jobStatus.packaging")
        : i18n.t("jobStatus.converting");
    case "tagging":
      return i18n.t("jobStatus.tagging");
    case "retrying":
      return i18n.t("jobStatus.retrying", { attempt: state.attempt, max: state.maxAttempts });
    case "completed":
      return i18n.t("jobStatus.completed");
    case "cancelled":
      return i18n.t("jobStatus.cancelled");
    case "error":
      return i18n.t("jobStatus.error", { message: state.message });
  }
}

export function jobProgressRatio(state: DownloadJobState): number {
  if (state.status === "downloading") {
    const total = state.bytesTotal;
    return total === undefined || total === 0 ? 0 : state.bytesReceived / total;
  }
  if (state.status === "converting") return state.ratio;
  if (state.status === "completed") return 1;
  return 0;
}

/** A job still occupying a worker slot — what the persistent panel shows. */
export function isJobActive(state: DownloadJobState): boolean {
  return (
    state.status === "resolving-formats" ||
    state.status === "downloading" ||
    state.status === "converting" ||
    state.status === "tagging" ||
    state.status === "retrying"
  );
}

/** A job that can still be cancelled — any active or pending state. */
export function isJobCancelable(state: DownloadJobState): boolean {
  return state.status !== "completed" && state.status !== "cancelled" && state.status !== "error";
}

/** A job that can be manually retried from the queue detail screen. */
export function isJobRetryable(state: DownloadJobState): boolean {
  return state.status === "error" || state.status === "cancelled";
}

/** The LED color for a job's current stage, shared by panel and detail rows. */
export function jobStatusColor(state: DownloadJobState): string {
  if (state.status === "downloading" || state.status === "retrying") return palette.gold;
  if (
    state.status === "resolving-formats" ||
    state.status === "converting" ||
    state.status === "tagging"
  ) {
    return palette.cyan;
  }
  if (state.status === "completed") return palette.green;
  if (state.status === "error") return palette.red;
  return palette.dim;
}
