import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  DodijeliVjestinu,
  OdobriGodisnji,
  OduzmiVjestinu,
  OtkaziGodisnji,
  PomakniGodisnji,
} from "../commands/commands.ts";
import {
  GodisnjiOdobren,
  GodisnjiOtkazan,
  GodisnjiPomaknut,
  VjestinaDodijeljena,
  VjestinaOduzeta,
} from "../events/events.ts";
import {
  employees,
  knows,
  type Zaposlenici,
} from "../projections/employees.ts";

export const dodijeliVjestinu = defineHandler({
  trigger: DodijeliVjestinu,
  handler: async ({ payload }, { getState, emit }) => {
    if (
      knows(await getState(employees), payload.zaposlenik, payload.vjestina)
    ) {
      throw new Error(
        `${payload.zaposlenik} already knows ${payload.vjestina}.`,
      );
    }
    await emit(VjestinaDodijeljena.create(payload));
  },
});

export const oduzmiVjestinu = defineHandler({
  trigger: OduzmiVjestinu,
  handler: async ({ payload }, { getState, emit }) => {
    if (
      !knows(await getState(employees), payload.zaposlenik, payload.vjestina)
    ) {
      throw new Error(
        `${payload.zaposlenik} does not know ${payload.vjestina}.`,
      );
    }
    await emit(VjestinaOduzeta.create(payload));
  },
});

function checkSpan(
  { godisnji }: Zaposlenici,
  span: { zaposlenik: string; od: string; do: string },
  skip?: string,
) {
  if (span.do < span.od) {
    throw new Error("Godisnji ends before it starts.");
  }
  const overlapping = Object.values(godisnji).some(
    (leave) =>
      leave.godisnjiId !== skip &&
      leave.zaposlenik === span.zaposlenik &&
      leave.od <= span.do &&
      span.od <= leave.do,
  );
  if (overlapping) {
    throw new Error(`${span.zaposlenik} is already on godisnji then.`);
  }
}

export const odobriGodisnji = defineHandler({
  trigger: OdobriGodisnji,
  handler: async ({ payload }, { getState, emit }) => {
    checkSpan(await getState(employees), payload);
    const godisnjiId = randomUUID();
    await emit(GodisnjiOdobren.create({ godisnjiId, ...payload }));
    return { godisnjiId };
  },
});

export const pomakniGodisnji = defineHandler({
  trigger: PomakniGodisnji,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(employees);
    const leave = state.godisnji[payload.godisnjiId];
    if (!leave) {
      throw new Error("Godisnji not found.");
    }
    checkSpan(
      state,
      { ...payload, zaposlenik: leave.zaposlenik },
      leave.godisnjiId,
    );
    await emit(GodisnjiPomaknut.create(payload));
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
