import { describe, expect, test } from "vitest";
import { dispatch, expectProjection, expectRejected, expectTypes, state } from "stelisjs/testing";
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
import { employees } from "../projections/employees.ts";

const week = { zaposlenik: "Lorena", od: "2026-10-07", do: "2026-10-09" };

describe("the crew", () => {
  test("starts with the seeded skills", () => {
    expect(state(employees).vjestine).toEqual({
      Lorena: ["glaziranje", "oslikavanje"],
      Mihael: ["oblikovanje", "rezanje"],
    });
  });

  test("learns a skill and loses it", async () => {
    await dispatch(DodijeliVjestinu, { zaposlenik: "Lorena", vjestina: "oblikovanje" });
    expectTypes(DodijeliVjestinu, VjestinaDodijeljena);
    expect(state(employees).vjestine.Lorena).toEqual(["glaziranje", "oslikavanje", "oblikovanje"]);

    await dispatch(OduzmiVjestinu, { zaposlenik: "Lorena", vjestina: "glaziranje" });
    expectTypes(OduzmiVjestinu, VjestinaOduzeta);
    expect(state(employees).vjestine.Lorena).toEqual(["oslikavanje", "oblikovanje"]);
  });

  test("refuses a skill already known or not known", async () => {
    await expectRejected(
      DodijeliVjestinu,
      { zaposlenik: "Mihael", vjestina: "rezanje" },
      "Mihael already knows rezanje.",
    );
    await expectRejected(
      OduzmiVjestinu,
      { zaposlenik: "Mihael", vjestina: "glaziranje" },
      "Mihael does not know glaziranje.",
    );
  });

  test("approves godišnji and cancels it", async () => {
    const { godisnjiId } = await dispatch(OdobriGodisnji, week);
    expectTypes(OdobriGodisnji, GodisnjiOdobren);
    expectProjection(employees, { godisnji: { [godisnjiId]: week } });

    await dispatch(OtkaziGodisnji, { godisnjiId });
    expectTypes(OtkaziGodisnji, GodisnjiOtkazan);
    expect(state(employees).godisnji).toEqual({});
  });

  test("refuses godišnji that ends before it starts or overlaps another", async () => {
    await expectRejected(
      OdobriGodisnji,
      { ...week, od: "2026-10-09", do: "2026-10-07" },
      "Godisnji ends before it starts.",
    );
    await dispatch(OdobriGodisnji, week);
    await expectRejected(
      OdobriGodisnji,
      { ...week, od: "2026-10-09", do: "2026-10-12" },
      "Lorena is already on godisnji then.",
    );
    await expectRejected(
      OtkaziGodisnji,
      { godisnjiId: crypto.randomUUID() },
      "Godisnji not found.",
    );
  });
});
