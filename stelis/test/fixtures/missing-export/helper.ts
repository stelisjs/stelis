// @ts-expect-error - deliberately imports a name the package does not export.
import { defineFeeder } from "event-stelis";

export const helper = defineFeeder({ name: "helper" });
