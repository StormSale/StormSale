/**
 * Sentry telemetry helpers for live Web3 context tagging and secret/JWT scrubbing.
 */
export {
  PRODUCTION_ERROR_SAMPLE_RATE,
  REDACTION_PATTERNS,
  REDACTED_VALUE,
  SENSITIVE_KEY_PATTERN,
  addErrorBreadcrumb,
  beforeSend,
  initErrorTracking,
  isErrorTrackingEnabled,
  scrubEvent,
  scrubString,
  scrubValue,
  setWeb3SentryContext,
  type RedactionPattern,
  type Web3SentryContext,
} from "./errorTracking";
