export type SessionTypeRefusal =
  | "unknown_session_type"
  | "invalid_session_type_settings"
  | "session_type_update_conflict";

export class SessionTypeError extends Error {
  readonly code: SessionTypeRefusal;
  readonly details?: unknown;
  constructor(code: SessionTypeRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "SessionTypeError";
    this.code = code;
    this.details = details;
  }
}
