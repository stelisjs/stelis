// @vitest-environment happy-dom

import { StrictMode } from "react";
import { afterEach, expect, test } from "vite-plus/test";
import { mount, type Mounted } from "../../../test/helpers/react.js";
import { ChatShadow } from "../chat-shadow.js";
import { chatRoot } from "./chat-test-root.js";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../ui/dropdown-menu.js";
import { Popover, PopoverContent } from "../ui/popover.js";
import { Select, SelectContent, SelectItem } from "../ui/select.js";
import { Tooltip, TooltipContent } from "../ui/tooltip.js";

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

test.each([
  [
    "dialog-content",
    <Dialog key="dialog-content" defaultOpen>
      <DialogContent>
        <DialogTitle>Chat</DialogTitle>
      </DialogContent>
    </Dialog>,
  ],
  [
    "dropdown-menu-content",
    <DropdownMenu key="dropdown-menu-content" defaultOpen>
      <DropdownMenuContent>
        <DropdownMenuItem>Attach</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  ],
  [
    "popover-content",
    <Popover key="popover-content" defaultOpen>
      <PopoverContent>Avatar</PopoverContent>
    </Popover>,
  ],
  [
    "select-content",
    <Select key="select-content" defaultOpen value="model">
      <SelectContent>
        <SelectItem value="model">Model</SelectItem>
      </SelectContent>
    </Select>,
  ],
  [
    "tooltip-content",
    <Tooltip key="tooltip-content" defaultOpen>
      <TooltipContent>Variables</TooltipContent>
    </Tooltip>,
  ],
])("%s stays in the chat shadow root", async (slot, content) => {
  mounted = await mount(<ChatShadow>{content}</ChatShadow>);
  const shadow = chatRoot();
  expect(shadow.querySelector(`[data-slot="${slot}"]`)).not.toBeNull();
  expect(document.querySelector(`[data-slot="${slot}"]`)).toBeNull();
  const chatStyles = [...shadow.querySelectorAll("style")].filter((style) =>
    style.textContent!.includes(".xterm"),
  );
  expect(chatStyles).toHaveLength(1);
});

test("each widget owns its styles and removes its host on unmount, including Strict Mode", async () => {
  const stylesBefore = document.querySelectorAll("style").length;
  mounted = await mount(
    <StrictMode>
      <ChatShadow>
        <button>First</button>
      </ChatShadow>
      <ChatShadow>
        <button>Second</button>
      </ChatShadow>
    </StrictMode>,
  );
  const hosts = [...document.querySelectorAll("stelis-chat")];
  expect(hosts).toHaveLength(2);
  expect(hosts[0]!.shadowRoot!.querySelector("button")!.textContent).toBe(
    "First",
  );
  expect(hosts[1]!.shadowRoot!.querySelector("button")!.textContent).toBe(
    "Second",
  );
  expect(document.querySelectorAll("style")).toHaveLength(stylesBefore);
  await mounted.unmount();
  mounted = undefined;
  expect(document.querySelectorAll("stelis-chat")).toHaveLength(0);
});
