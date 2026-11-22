export class LogCopyFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LogCopyFailed";
  }
}
