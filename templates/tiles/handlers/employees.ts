import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  DodijeliVjestinu,
  OdobriGodisnji,
  OduzmiVjestinu,
  OtkaziGodisnji,
} from "../commands/commands.ts";
import {
  GodisnjiOdobren,
  GodisnjiOtkazan,
  VjestinaDodijeljena,
  VjestinaOduzeta,
} from "../events/events.ts";
import { employees, knows } from "../projections/employees.ts";

export const dodijeliVjestinu = defineHandler({
  trigger: DodijeliVjestinu,
  handler: async ({ payload }, { getState, emit }) => {
    if (knows(await getState(employees), payload.zaposlenik, payload.vjestina)) {
      throw new Error(`${payload.zaposlenik} already knows ${payload.vjestina}.`);
    }
    await emit(VjestinaDodijeljena.create(payload));
  },
});

export const oduzmiVjestinu = defineHandler({
  trigger: OduzmiVjestinu,
  handler: async ({ payload }, { getState, emit }) => {
    if (!knows(await getState(employees), payload.zaposlenik, payload.vjestina)) {
      throw new Error(`${payload.zaposlenik} does not know ${payload.vjestina}.`);
    }
    await emit(VjestinaOduzeta.create(payload));
  },
});

export const odobriGodisnji = defineHandler({
  trigger: OdobriGodisnji,
  handler: async ({ payload }, { getState, emit }) => {
    if (payload.do < payload.od) {
      throw new Error("Godisnji ends before it starts.");
    }
    const { godisnji } = await getState(employees);
    const overlapping = Object.values(godisnji).some(
      (leave) =>
        leave.zaposlenik === payload.zaposlenik && leave.od <= payload.do && payload.od <= leave.do,
    );
    if (overlapping) {
      throw new Error(`${payload.zaposlenik} is already on godisnji then.`);
    }
    const godisnjiId = randomUUID();
    await emit(GodisnjiOdobren.create({ godisnjiId, ...payload }));
    return { godisnjiId };
  },
});

export const otkaziGodisnji = defineHandler({
  trigger: OtkaziGodisnji,
  handler: async ({ payload }, { getState, emit }) => {
    if (!(await getState(employees)).godisnji[payload.godisnjiId]) {
      throw new Error("Godisnji not found.");
    }
    await emit(GodisnjiOtkazan.create(payload));
  },
});
