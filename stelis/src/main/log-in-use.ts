export class LogInUse extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LogInUse";
  }
}
