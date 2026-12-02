import type { Scenario } from "stelisjs/testing";
import { CheckJobAd } from "../../commands/commands.ts";
import { JobAdChecked } from "../../events/events.ts";
import { ad } from "../given.ts";

export default {
  description:
    "rejects marking an ad as a duplicate of an ad that is itself one",
  given: [
    ad(1),
    ad(2),
    ad(3),
    JobAdChecked.create({ jobNum: 1 }),
    JobAdChecked.create({ jobNum: 2, duplicateOf: 1 }),
  ],
  when: [CheckJobAd.create({ jobNum: 3, duplicateOf: 2 })],
  rejected: /Job ad #2 is itself a duplicate of #1/,
} satisfies Scenario;
