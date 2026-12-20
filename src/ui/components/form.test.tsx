import { describe, expect, it } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act, useState } from "react";

import { Form, choicesOf, type FormRow } from "@/ui/components/form";

function Harness() {
  const [value, setValue] = useState("A");
  const [submitted, setSubmitted] = useState(false);

  const rows: readonly FormRow[] = [
    { kind: "heading", label: "Section" },
    {
      kind: "choice",
      id: "one",
      label: "One",
      choices: choicesOf(["A", "B", "C"], value, (letter) => letter, setValue),
    },
    {
      kind: "action",
      id: "go",
      label: "Go",
      onTrigger: () => setSubmitted(true),
    },
  ];

  return (
    <>
      <Form rows={rows} />
      <text>{`choice=${value} submitted=${submitted}`}</text>
    </>
  );
}

function flushAsyncWork(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * `waitForFrame()` pumps the renderer's own scheduler, not React's — key
 * presses update state on a later tick of the renderer's own event loop, not
 * synchronously. Wrapping the press + a real tick in `act()` lets React
 * batch and flush that update instead of warning about it.
 */
function interact(fireInput: () => void): Promise<void> {
  return act(async () => {
    fireInput();
    await flushAsyncWork();
  });
}

describe("Form", () => {
  it("GIVEN a focused choice row WHEN pressing left or right THEN cycles choices and wraps around", async () => {
    const setup = await testRender(<Harness />, { width: 60, height: 12 });

    try {
      await setup.renderOnce();
      let frame = await setup.waitForFrame((text) => text.includes("choice=A"));
      expect(frame).toContain("[x] A");

      await interact(() => setup.mockInput.pressArrow("right"));
      frame = await setup.waitForFrame((text) => text.includes("choice=B"));
      expect(frame).toContain("[x] B");

      await interact(() => setup.mockInput.pressArrow("right"));
      await interact(() => setup.mockInput.pressArrow("right")); // past C wraps back to A
      frame = await setup.waitForFrame((text) => text.includes("choice=A"));
      expect(frame).toContain("[x] A");

      await interact(() => setup.mockInput.pressArrow("left")); // before A wraps to C
      frame = await setup.waitForFrame((text) => text.includes("choice=C"));
      expect(frame).toContain("[x] C");
    } finally {
      setup.renderer.destroy();
    }
  });

  it("GIVEN a form with choices and actions WHEN moving down and pressing Enter THEN triggers the action", async () => {
    const setup = await testRender(<Harness />, { width: 60, height: 12 });

    try {
      await setup.renderOnce();
      await setup.waitForFrame((text) => text.includes("choice=A"));

      await interact(() => setup.mockInput.pressArrow("down"));
      await interact(() => setup.mockInput.pressEnter());

      const frame = await setup.waitForFrame((text) => text.includes("submitted=true"));
      expect(frame).toContain("submitted=true");
    } finally {
      setup.renderer.destroy();
    }
  });

  it("GIVEN a form WHEN rendered THEN displays all choices and actions at once", async () => {
    const setup = await testRender(<Harness />, { width: 60, height: 12 });

    try {
      await setup.renderOnce();
      const frame = await setup.waitForFrame((text) => text.includes("choice=A"));
      expect(frame).toContain("A");
      expect(frame).toContain("B");
      expect(frame).toContain("C");
      expect(frame).toContain("Go");
    } finally {
      setup.renderer.destroy();
    }
  });
});
