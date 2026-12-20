import { useCallback, useEffect, useRef, useState } from "react";
import { useKeyboard } from "@opentui/react";
import { useTranslation } from "react-i18next";

import type { Playlist, Video } from "@/domain/media";
import { glyphs, selectStyle } from "@/ui/theme";
import { formatPlaylistItemSummary } from "@/ui/format-video-summary";
import { ErrorLine, Screen, Spinner } from "@/ui/components/chrome";
import { failureMessage } from "@/errors/human-message";
import type { NonEmptyArray } from "@/ui/flow";
import { useServices } from "@/ui/services-context";

type Row =
  | { readonly kind: "video"; readonly video: Video }
  | { readonly kind: "select-all" }
  | { readonly kind: "select-none" }
  | { readonly kind: "load-more" }
  | { readonly kind: "confirm" };

type Props = {
  readonly playlist: Playlist;
  readonly onConfirm: (videos: NonEmptyArray<Video>) => void;
  readonly onBack: () => void;
};

/** Lists a playlist's entries and lets the user pick which to download. */
export function PlaylistItemsScreen({ playlist, onConfirm, onBack }: Props) {
  const { t } = useTranslation();
  const { extraction } = useServices();
  const [items, setItems] = useState<readonly Video[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [checked, setChecked] = useState<ReadonlySet<Video["id"]>>(new Set());

  const [status, setStatus] = useState<
    { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string }
  >({ kind: "loading" });

  const [notice, setNotice] = useState<string | undefined>(undefined);

  const abortRef = useRef<AbortController | undefined>(undefined);

  useKeyboard((key) => {
    if (key.name === "escape") onBack();
  });

  const loadPage = useCallback(
    (pageToken: string | undefined): void => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus({ kind: "loading" });
      extraction.listPlaylistItems(playlist.id, pageToken, controller.signal).then(
        (page) => {
          if (controller.signal.aborted) return;
          setItems((current) => [...current, ...page.items]);
          setNextPageToken(page.nextPageToken);
          setStatus({ kind: "ready" });
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          setStatus({
            kind: "error",
            message: failureMessage(cause, t("playlistItems.loadError")),
          });
        },
      );
    },
    [playlist.id, extraction, t],
  );

  useEffect(() => {
    loadPage(undefined);

    return () => abortRef.current?.abort();
  }, [loadPage]);

  if (status.kind === "loading" && items.length === 0) {
    return (
      <Screen title={playlist.title} hints={[]}>
        <Spinner label={t("playlistItems.loading")} />
      </Screen>
    );
  }

  if (status.kind === "error") {
    return (
      <Screen title={playlist.title} hints={[]}>
        <ErrorLine message={status.message} />
      </Screen>
    );
  }

  const rows: readonly Row[] = [
    ...items.map((video): Row => ({ kind: "video", video })),
    { kind: "select-all" },
    { kind: "select-none" },
    ...(nextPageToken !== undefined ? [{ kind: "load-more" } as const] : []),
    { kind: "confirm" },
  ];

  return (
    <Screen
      title={playlist.title}
      subtitle={
        t("playlistItems.counter", { selected: checked.size, total: items.length }) +
        (nextPageToken !== undefined && playlist.videoCount > items.length
          ? `  ·  ${t("playlistItems.moreInPlaylist", { count: playlist.videoCount })}`
          : "")
      }
      hints={[
        { keys: "↑↓", label: t("hints.move") },
        { keys: "Enter", label: t("hints.toggle") },
        { keys: "Esc", label: t("hints.back") },
      ]}
    >
      <select
        focused
        width="100%"
        // Each option renders name + description on two rows; +1 for the scroll indicator.
        height={Math.min(rows.length * 2 + 1, 21)}
        options={rows.map((row) => {
          if (row.kind === "video") {
            return {
              name: `${checked.has(row.video.id) ? glyphs.checked : glyphs.unchecked} ${row.video.title}`,
              description: formatPlaylistItemSummary(row.video),
            };
          }

          if (row.kind === "select-all") {
            return { name: t("playlistItems.selectAll"), description: "" };
          }

          if (row.kind === "select-none") {
            return { name: t("playlistItems.selectNone"), description: "" };
          }

          if (row.kind === "load-more") {
            return { name: t("playlistItems.loadMore"), description: "" };
          }

          return {
            name: t("playlistItems.continueWith", { count: checked.size }),
            description: "",
          };
        })}
        // react-doctor-disable-next-line react-doctor/no-unknown-property -- real OpenTUI `Select` prop (@opentui/core/renderables/Select.d.ts), not an unrecognized DOM attribute
        showScrollIndicator
        {...selectStyle}
        onSelect={(index) => {
          const row = rows[index];

          if (row === undefined) return;

          if (row.kind === "video") {
            setChecked((current) => {
              const next = new Set(current);

              if (next.has(row.video.id)) next.delete(row.video.id);
              else next.add(row.video.id);

              return next;
            });

            return;
          }

          if (row.kind === "select-all") {
            setChecked(new Set(items.map((video) => video.id)));

            return;
          }

          if (row.kind === "select-none") {
            setChecked(new Set());

            return;
          }

          if (row.kind === "load-more") {
            loadPage(nextPageToken);

            return;
          }

          const [first, ...rest] = items.filter((video) => checked.has(video.id));

          if (first === undefined) {
            setNotice(t("playlistItems.selectAtLeastOne"));

            return;
          }

          onConfirm([first, ...rest]);
        }}
      />
      {status.kind === "loading" ? <Spinner label={t("playlistItems.loadingMore")} /> : undefined}
      {notice !== undefined ? <ErrorLine message={notice} /> : undefined}
    </Screen>
  );
}
