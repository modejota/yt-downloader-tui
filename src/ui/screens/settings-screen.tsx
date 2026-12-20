import { useState } from "react";
import { useKeyboard } from "@opentui/react";
import { useTranslation } from "react-i18next";

import {
  DUPLICATE_POLICIES,
  LANGUAGES,
  MAX_CONCURRENT_DOWNLOADS_HARD_CAP,
  QUEUE_PANEL_POSITIONS,
  type Defaults,
} from "@/domain/config";
import { saveDefaults } from "@/config/index";
import {
  AUDIO_BITRATES,
  AUDIO_FORMATS,
  AUDIO_QUALITY_MODES,
  audioFormatHasBitrateChoice,
} from "@/ui/format-options";
import { APP_VERSION, checkForUpdate, installUpdate } from "@/updater/index";
import { Form, choicesOf, type Choice, type FormRow } from "@/ui/components/form";
import { LegalNoticeScreen } from "@/ui/screens/legal-notice-screen";
import { Screen } from "@/ui/components/chrome";
import { useServices } from "@/ui/services-context";

const SEARCH_RESULT_PRESETS: readonly number[] = [5, 10, 15, 20, 30, 50];

const PARALLEL_DOWNLOADS = Array.from(
  { length: MAX_CONCURRENT_DOWNLOADS_HARD_CAP },
  (_, index) => index + 1,
);

/** Keeps a preset list usable when the persisted value isn't one of the presets. */
function withCurrent(values: readonly number[], current: number): number[] {
  return values.includes(current) ? [...values] : [...values, current].sort((a, b) => a - b);
}

export function SettingsScreen({ onBack }: { readonly onBack: () => void }) {
  const { t } = useTranslation();
  const { defaults, updateDefaults, availableUpdate, setAvailableUpdate } = useServices();
  const [showLegalNotice, setShowLegalNotice] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | undefined>(undefined);
  const [updateBusy, setUpdateBusy] = useState(false);

  useKeyboard((key) => {
    if (key.name !== "escape") return;

    if (showLegalNotice) setShowLegalNotice(false);
    else onBack();
  });

  if (showLegalNotice) {
    return <LegalNoticeScreen onContinue={() => setShowLegalNotice(false)} />;
  }

  /** Each choice saves on its own: settings autosave as the user moves through them. */
  function choicesFor<Key extends keyof Defaults>(
    key: Key,
    values: readonly Defaults[Key][],
    describe: (value: Defaults[Key]) => string,
  ): Choice[] {
    return choicesOf(values, defaults[key], describe, (value) => save({ [key]: value }));
  }

  function save(partial: Partial<Defaults>): void {
    void saveDefaults(partial).then(updateDefaults);
  }

  async function handleUpdateAction(): Promise<void> {
    if (updateBusy) return;
    setUpdateBusy(true);

    try {
      if (availableUpdate !== undefined) {
        setUpdateMessage(t("updater.downloading", { latest: availableUpdate.latestVersion }));
        const result = await installUpdate(availableUpdate);

        if (result.ok) {
          setAvailableUpdate?.(undefined);
          setUpdateMessage(t("updater.installed", { latest: result.version }));
        } else if (result.reason === "dev-mode") {
          setUpdateMessage(t("updater.devMode"));
        } else {
          setUpdateMessage(t("updater.failed", { message: result.message }));
        }

        return;
      }

      setUpdateMessage(t("updater.checking"));
      const check = await checkForUpdate();

      if (check.kind === "available") {
        setAvailableUpdate?.(check);
        setUpdateMessage(
          t("updater.available", { latest: check.latestVersion, current: check.currentVersion }),
        );
      } else if (check.kind === "up-to-date") {
        setUpdateMessage(t("updater.upToDate", { version: check.currentVersion }));
      } else {
        setUpdateMessage(t("updater.failed", { message: check.message }));
      }
    } finally {
      setUpdateBusy(false);
    }
  }

  const upperCase = (value: string) => value.toUpperCase();

  const rows: FormRow[] = [
    { kind: "heading", label: t("settings.generalHeading") },
    {
      kind: "choice",
      id: "language",
      label: t("settings.languageLabel"),
      choices: choicesFor("language", LANGUAGES, (language) => t(`settings.language.${language}`)),
    },
    { kind: "heading", label: t("settings.defaultsHeading") },
    {
      kind: "choice",
      id: "audio-format",
      label: t("settings.audioFormatLabel"),
      choices: choicesFor("defaultAudioFormat", AUDIO_FORMATS, upperCase),
    },
    ...(audioFormatHasBitrateChoice(defaults.defaultAudioFormat)
      ? ([
          {
            kind: "choice",
            id: "audio-bitrate",
            label: t("settings.audioBitrateLabel"),
            choices: choicesFor("defaultAudioBitrateKbps", AUDIO_BITRATES, (value) =>
              value === "max" ? t("settings.best") : `${value}`,
            ),
          },
          {
            kind: "choice",
            id: "audio-quality-mode",
            label: t("settings.qualityModeLabel"),
            choices: choicesFor("defaultAudioQualityMode", AUDIO_QUALITY_MODES, upperCase),
          },
        ] as const)
      : []),
    { kind: "heading", label: t("settings.downloadsHeading") },
    {
      kind: "input",
      id: "download-folder",
      label: t("settings.folderLabel"),
      value: defaults.downloadFolder,
      placeholder: t("settings.folderPlaceholder"),
      onSubmit: (value) => {
        if (value.trim().length > 0) save({ downloadFolder: value.trim() });
      },
    },
    {
      kind: "choice",
      id: "parallel",
      label: t("settings.parallelLabel"),
      choices: choicesFor("maxConcurrentDownloads", PARALLEL_DOWNLOADS, String),
    },
    {
      kind: "choice",
      id: "search-results",
      label: t("settings.resultsLabel"),
      choices: choicesFor(
        "searchResultsCount",
        withCurrent(SEARCH_RESULT_PRESETS, defaults.searchResultsCount),
        String,
      ),
    },
    {
      kind: "choice",
      id: "panel-position",
      label: t("settings.panelLabel"),
      choices: choicesFor("queuePanelPosition", QUEUE_PANEL_POSITIONS, (position) =>
        t(`settings.panel.${position}`),
      ),
    },
    {
      kind: "choice",
      id: "embed-metadata",
      label: t("settings.metadataLabel"),
      choices: choicesFor("embedMetadata", [false, true], (embed) =>
        embed ? t("settings.yes") : t("settings.no"),
      ),
    },
    {
      kind: "choice",
      id: "duplicate-policy",
      label: t("settings.duplicatesLabel"),
      choices: choicesFor("duplicatePolicy", DUPLICATE_POLICIES, (policy) =>
        t(`settings.duplicates.${policy}`),
      ),
    },
    {
      kind: "choice",
      id: "normalize-audio",
      label: t("settings.normalizeLabel"),
      choices: choicesFor("normalizeAudio", [false, true], (normalize) =>
        normalize ? t("settings.yes") : t("settings.no"),
      ),
    },
    { kind: "heading", label: t("settings.aboutHeading") },
    {
      kind: "action",
      id: "check-updates",
      label:
        availableUpdate !== undefined
          ? t("updater.installAction", { latest: availableUpdate.latestVersion })
          : t("settings.checkUpdatesLabel"),
      tone: availableUpdate !== undefined ? "primary" : "normal",
      onTrigger: () => void handleUpdateAction(),
    },
    ...(updateMessage !== undefined
      ? ([{ kind: "info", text: updateMessage, tone: "dim" }] as const)
      : []),
    {
      kind: "action",
      id: "legal-notice",
      label: t("settings.legalNoticeLabel"),
      tone: "normal",
      onTrigger: () => setShowLegalNotice(true),
    },
    {
      kind: "info",
      text: `${t("settings.versionLabel", { version: APP_VERSION })} · ${t("settings.savesAutomatically")}`,
      tone: "dim",
    },
  ];

  return (
    <Screen
      title={t("settings.title")}
      hints={[
        { keys: "↑↓", label: t("hints.move") },
        { keys: "←→", label: t("hints.change") },
        { keys: "Esc", label: t("hints.back") },
      ]}
    >
      <Form rows={rows} />
    </Screen>
  );
}
