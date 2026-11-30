export class ReadModelNotHere extends Error {
  constructor(name: string) {
    super(
      `Read model "${name}" does not run on this process. ` +
        `A UI query is answered by the API process, so a read model that UI queries use goes in the top-level \`readModels\`.`,
    );
    this.name = "ReadModelNotHere";
  }
}

export class UnknownReadModel extends Error {
  constructor() {
    super("The read model is not in `readModels`.");
    this.name = "UnknownReadModel";
  }
}
