// @ts-expect-error - deliberately imports a name the package does not export.
import { defineFeeder } from "stelisjs";

export const helper = defineFeeder({ name: "helper" });
