// @vitest-environment happy-dom
import { afterEach, expect, test } from "vite-plus/test";
import { act } from "react";
import { mount, type Mounted } from "../../../test/helpers/react.js";
import { Squishmoji } from "../index.js";
import { bodyColor } from "../squishmoji/color.js";

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const paths = () => [...mounted!.container.querySelectorAll("svg path")];
const eyes = () =>
  paths()
    .slice(1)
    .map((path) => path.outerHTML);

test("draws the shape in the seed's colour with two eyes, at the given size", async () => {
  mounted = await mount(
    <Squishmoji
      seed="space-explorer"
      shape="cat"
      expression="loving"
      size={48}
      animate={false}
    />,
  );
  const svg = mounted.container.querySelector("svg")!;
  expect(svg.getAttribute("width")).toBe("48");
  expect(svg.getAttribute("height")).toBe("48");
  expect(paths()).toHaveLength(3);
  expect(paths()[0]!.getAttribute("fill")).toBe(bodyColor("space-explorer"));
});

test("the same seed, shape and expression draw the same face, and another expression draws other eyes", async () => {
  mounted = await mount(
    <>
      <Squishmoji seed="a" shape="star" expression="happy" animate={false} />
      <Squishmoji seed="a" shape="star" expression="happy" animate={false} />
      <Squishmoji seed="a" shape="star" expression="sad" animate={false} />
    </>,
  );
  const [first, second, third] = [
    ...mounted.container.querySelectorAll("svg"),
  ].map((svg) => svg.outerHTML);
  expect(first).toBe(second);
  expect(third).not.toBe(first);
});

const point = async (type: "pointerover" | "pointerout") => {
  await act(async () => {
    mounted!.container
      .querySelector("span")!
      .dispatchEvent(new PointerEvent(type, { bubbles: true }));
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
};

test("with animOnHover, hovering changes the expression and leaving restores it", async () => {
  mounted = await mount(
    <Squishmoji seed="a" expression="happy" animate={false} animOnHover />,
  );
  const resting = eyes();
  await point("pointerover");
  const surprised = eyes();
  expect(surprised).not.toEqual(resting);
  await point("pointerout");
  expect(eyes()).toEqual(resting);
});

test("without animOnHover, hovering leaves the expression alone", async () => {
  mounted = await mount(
    <Squishmoji seed="a" expression="happy" animate={false} />,
  );
  const resting = eyes();
  await point("pointerover");
  expect(eyes()).toEqual(resting);
});

test("an animated face keeps its body and moves its eyes", async () => {
  mounted = await mount(<Squishmoji seed="a" shape="ghost" />);
  const body = paths()[0]!.outerHTML;
  const before = eyes();
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(eyes()).not.toEqual(before);
  expect(paths()[0]!.outerHTML).toBe(body);
});
