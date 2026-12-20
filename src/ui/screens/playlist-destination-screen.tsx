import { useTranslation } from "react-i18next";

import type { Playlist } from "@/domain/media";
import {
  ensureWritable,
  resolveDestinationWithPolicy,
  resolveDownloadDirectory,
} from "@/filesystem/index";
import { outputExtension } from "@/ui/format-options";
import { DestinationFolderScreen } from "@/ui/components/destination-folder-screen";
import { useServices } from "@/ui/services-context";
import type { VideoSelectionPair } from "@/ui/screens/playlist-format-flow";

type Props = {
  readonly playlist: Playlist;
  readonly pairs: readonly VideoSelectionPair[];
  readonly onDone: (enqueuedCount: number, skippedCount: number) => void;
  readonly onBack: () => void;
};

export function PlaylistDestinationScreen({ playlist, pairs, onDone, onBack }: Props) {
  const { t } = useTranslation();
  const { defaults, downloadQueue } = useServices();

  async function handleSubmitFolder(downloadFolder: string): Promise<void> {
    const directoryPath = await resolveDownloadDirectory(downloadFolder, playlist.title);
    await ensureWritable(directoryPath);

    const indexWidth = Math.max(2, String(pairs.length).length);

    const resolved = await Promise.all(
      pairs.map(async (pair, index) => {
        const baseName = `${String(index + 1).padStart(indexWidth, "0")} - ${pair.video.title}`;

        const resolution = await resolveDestinationWithPolicy(
          directoryPath,
          baseName,
          outputExtension(pair.selection),
          defaults.duplicatePolicy,
        );

        return { pair, resolution };
      }),
    );

    let enqueued = 0;
    let skipped = 0;

    for (const { pair, resolution } of resolved) {
      if (resolution.kind === "skipped") {
        skipped += 1;
        continue;
      }

      downloadQueue.enqueue({
        video: pair.video,
        selection: pair.selection,
        destination: resolution.destination,
        embedMetadata: defaults.embedMetadata,
        normalizeAudio: defaults.normalizeAudio,
      });
      enqueued += 1;
    }

    onDone(enqueued, skipped);
  }

  return (
    <DestinationFolderScreen
      subtitle={t("playlistDestination.subtitle", {
        title: playlist.title,
        count: pairs.length,
      })}
      cardTitle={t("playlistDestination.folderCardTitle")}
      hint={t("playlistDestination.folderHint", { title: playlist.title })}
      busyLabel={t("playlistDestination.preparing")}
      genericError={t("playlistDestination.genericError")}
      onSubmitFolder={handleSubmitFolder}
      onBack={onBack}
    />
  );
}
