import { useTranslation } from "react-i18next";

import type { FormatCandidate, MediaSelection, Video } from "@/domain/media";
import type { Destination } from "@/domain/queue";
import {
  checkDiskSpaceFor,
  ensureWritable,
  resolveDestinationWithPolicy,
  resolveDownloadDirectory,
} from "@/filesystem/index";
import { outputExtension } from "@/ui/format-options";
import { estimateBytes, mediaDetails } from "@/ui/format-summary";
import { videoSummary } from "@/ui/format-video-summary";
import { DestinationFolderScreen } from "@/ui/components/destination-folder-screen";
import { MediaCard } from "@/ui/components/media-card";
import { useServices } from "@/ui/services-context";

type Props = {
  readonly video: Video;
  readonly candidates: readonly FormatCandidate[];
  readonly selection: MediaSelection;
  readonly onConfirm: (destination: Destination) => void;
  readonly onSkip: () => void;
  readonly onBack: () => void;
};

/** Destination folder, defaulting to the configured downloads folder. */
export function DestinationScreen({
  video,
  candidates,
  selection,
  onConfirm,
  onSkip,
  onBack,
}: Props) {
  const { t } = useTranslation();
  const { defaults } = useServices();

  async function handleSubmitFolder(downloadFolder: string): Promise<void> {
    const directoryPath = await resolveDownloadDirectory(downloadFolder, undefined);
    await ensureWritable(directoryPath);
    const resolution = await resolveDestinationWithPolicy(
      directoryPath,
      video.title,
      outputExtension(selection),
      defaults.duplicatePolicy,
    );
    if (resolution.kind === "skipped") {
      onSkip();
      return;
    }
    await checkDiskSpaceFor(directoryPath, estimateBytes(candidates));
    onConfirm(resolution.destination);
  }

  return (
    <DestinationFolderScreen
      header={
        <MediaCard
          title={video.title}
          meta={videoSummary(video)}
          details={mediaDetails(video.title, selection, estimateBytes(candidates))}
        />
      }
      cardTitle={t("destination.folderCardTitle")}
      busyLabel={t("destination.checking")}
      genericError={t("destination.genericError")}
      onSubmitFolder={handleSubmitFolder}
      onBack={onBack}
    />
  );
}
