import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Response } from "express";
import type { StelisConfig } from "../../core/config/services/config.js";
import {
  FULL_ACCESS,
  roleAccess,
  type Access,
  type UserRoles,
} from "../../core/eventsourcing/services/access.js";
import { HttpError } from "./errors.js";

export interface AccessOptions {
  roles?: UserRoles;
  roleOf?: StelisConfig["roleOf"];
  token?: string;
}

export type AccessOf = (req: IncomingMessage) => Promise<Access>;

export function requestAccess({ roles, roleOf, token }: AccessOptions = {}): AccessOf {
  if (roles === undefined || roleOf === undefined) {
    return async () => FULL_ACCESS;
  }
  const byRole = new Map(
    Object.entries(roles).map(([role, entries]) => [role, roleAccess(role, entries)]),
  );
  const machine = token === undefined || token === "" ? undefined : digest(token);
  return async (req) => {
    const bearer = bearerOf(req);
    if (machine !== undefined && bearer !== undefined && timingSafeEqual(digest(bearer), machine)) {
      return FULL_ACCESS;
    }
    const role = await roleOf(webRequest(req));
    const access = role === undefined ? undefined : byRole.get(role);
    if (access === undefined) {
      throw new HttpError(401, "unauthenticated", "This request has no user role.");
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

function bearerOf(req: IncomingMessage): string | undefined {
  const match = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "");
  return match?.[1]?.trim() || undefined;
}

function webRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    for (const each of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, each);
    }
  }
  return new Request(requestUrl(req), { headers });
}

function requestUrl(req: IncomingMessage): URL {
  try {
    return new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  } catch {
    return new URL(req.url ?? "/", "http://localhost");
  }
}
