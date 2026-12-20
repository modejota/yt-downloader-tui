import { i18n, type TranslationKey } from "@/i18n/index";
import { DomainError, type DomainErrorKind } from "@/errors/domain-error";

const KEY_BY_KIND = {
  "video-unavailable": "errors.videoUnavailable",
  "unsupported-source": "errors.unsupportedSource",
  network: "errors.network",
  "rate-limited": "errors.rateLimited",
  "disk-space": "errors.diskSpace",
  "filesystem-permission": "errors.filesystemPermission",
  "format-unavailable": "errors.formatUnavailable",
  conversion: "errors.conversion",
  unknown: "errors.unknown",
} as const satisfies Record<DomainErrorKind, TranslationKey>;

export function toHumanMessage(error: DomainError): string {
  // JUSTIFICATION: every DomainErrorContextMap value is a flat string-valued record compatible with i18next interpolation.
  return i18n.t(KEY_BY_KIND[error.kind], error.context as Record<string, string>);
}

/**
 * What the user is told when an operation fails: a DomainError's human message, or the caller's
 * generic `fallback` for anything unexpected — never a raw stack trace.
 */
export function failureMessage(cause: unknown, fallback: string): string {
  return cause instanceof DomainError ? toHumanMessage(cause) : fallback;
}
