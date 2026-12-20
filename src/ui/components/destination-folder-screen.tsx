import { useState, type ReactNode } from "react";
import { useKeyboard } from "@opentui/react";
import { useTranslation } from "react-i18next";

import { failureMessage } from "@/errors/human-message";
import { IDLE_STATUS, type AsyncStatus } from "@/ui/flow";
import { onSubmitString } from "@/ui/opentui-input-fix";
import { Card, ErrorLine, Screen, Spinner } from "@/ui/components/chrome";
import { inputStyle, palette } from "@/ui/theme";
import { useServices } from "@/ui/services-context";

type Props = {
  readonly subtitle?: string;
  readonly header?: ReactNode;
  readonly cardTitle: string;
  readonly hint?: string;
  readonly busyLabel: string;
  readonly genericError: string;
  readonly onSubmitFolder: (downloadFolder: string) => Promise<void>;
  readonly onBack: () => void;
};

/** Shared destination-folder prompt used by both single-video and playlist flows. */
export function DestinationFolderScreen({
  subtitle,
  header,
  cardTitle,
  hint,
  busyLabel,
  genericError,
  onSubmitFolder,
  onBack,
}: Props) {
  const { defaults } = useServices();
  const { t } = useTranslation();
  const [status, setStatus] = useState<AsyncStatus>(IDLE_STATUS);

  useKeyboard((key) => {
    if (key.name === "escape") onBack();
  });

  async function handleSubmit(folder: string): Promise<void> {
    const downloadFolder = folder.trim().length === 0 ? defaults.downloadFolder : folder.trim();
    setStatus({ kind: "busy" });

    try {
      await onSubmitFolder(downloadFolder);
    } catch (cause) {
      setStatus({ kind: "error", message: failureMessage(cause, genericError) });
    }
  }

  return (
    <Screen
      title={t("destination.title")}
      subtitle={subtitle}
      hints={[
        { keys: "Enter", label: t("hints.confirm") },
        { keys: "Esc", label: t("hints.back") },
      ]}
    >
      {header}
      <Card title={cardTitle}>
        {hint !== undefined ? <text fg={palette.dim}>{hint}</text> : undefined}
        <input
          focused={status.kind !== "busy"}
          width="100%"
          value={defaults.downloadFolder}
          onSubmit={onSubmitString(handleSubmit)}
          {...inputStyle}
        />
      </Card>
      {status.kind === "busy" ? <Spinner label={busyLabel} /> : undefined}
      {status.kind === "error" ? <ErrorLine message={status.message} /> : undefined}
    </Screen>
  );
}
