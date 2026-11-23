export class GroupInUse extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GroupInUse";
  }
}
