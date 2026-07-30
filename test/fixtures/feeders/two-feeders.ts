import { defineFeeder } from "event-orchid";

export const first = defineFeeder({ name: "first", start: () => {} });
export const second = defineFeeder({ name: "second", start: () => {} });
