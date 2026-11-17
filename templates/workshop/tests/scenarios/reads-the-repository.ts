import type { Scenario } from "stelisjs/testing";
import { LoadRepository } from "../../commands/commands.ts";
import { workshop } from "../../project.config.ts";
import type { State } from "../../ui/workshop/state.ts";

export default {
  description: "reads the repository's path, main branch and workflows",
  when: [LoadRepository.create({})],
  expectUiState: {
    repository: {
      path: workshop.target,
      mainBranch: "main",
      workflows: workshop.workflows.map(({ name }) => ({ name })),
    },
  },
} satisfies Scenario<State>;
