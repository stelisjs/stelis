import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Response } from "express";
import {
  FULL_ACCESS,
  roleAccess,
  type Access,
  type UserRoles,
} from "../../core/eventsourcing/services/access.js";
import type { Queries } from "../../core/eventsourcing/services/queries.js";
import { ReadUserRole } from "../../core/system/commands/stelis-commands.js";
import { HttpError } from "./errors.js";

export interface AccessOptions {
  roles?: UserRoles;
  token?: string;
}

export type AccessOf = (req: IncomingMessage) => Promise<Access>;

export function requestAccess(
  { roles, token }: AccessOptions = {},
  queries?: Queries,
): AccessOf {
  if (roles === undefined) {
    return async () => FULL_ACCESS;
  }
  const byRole = new Map(
    Object.entries(roles).map(([role, entries]) => [
      role,
      roleAccess(role, entries),
    ]),
  );
  const machine =
    token === undefined || token === "" ? undefined : tokenCheck(token);
  return async (req) => {
    const bearer = bearerOf(req);
    if (machine !== undefined && bearer !== undefined && machine(bearer)) {
      return FULL_ACCESS;
    }
    const role = await roleOf(req, queries);
    const access = role === undefined ? undefined : byRole.get(role);
    if (access === undefined) {
      throw new HttpError(
        401,
        "unauthenticated",
        "This request has no user role.",
      );
    }
    return access;
  };
}

export function accessFor(res: Response): Access {
  return res.locals.access as Access;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function tokenCheck(expected: string): (token: string) => boolean {
  const wanted = digest(expected);
  return (token) => timingSafeEqual(digest(token), wanted);
}

export function bearerOf(req: IncomingMessage): string | undefined {
  const match = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "");
  return match?.[1]?.trim() || undefined;
}

async function roleOf(
  req: IncomingMessage,
  queries: Queries | undefined,
): Promise<string | undefined> {
  if (queries === undefined) {
    return undefined;
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) {
      headers[name] = Array.isArray(value) ? value.join(", ") : value;
    }
  }
  try {
    const { role } = await queries.query(
      ReadUserRole.create({ url: requestUrl(req).href, headers }),
    );
    return role;
  } catch {
    return undefined;
  }
}

function requestUrl(req: IncomingMessage): URL {
  try {
    return new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  } catch {
    return new URL(req.url ?? "/", "http://localhost");
  }
}
