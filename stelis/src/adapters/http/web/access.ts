import { createHash, timingSafeEqual } from "node:crypto";
import {
  FULL_ACCESS,
  roleAccess,
  type Access,
  type UserRoles,
} from "../../../core/eventsourcing/services/access.js";
import type { Queries } from "../../../core/eventsourcing/services/queries.js";
import { ReadUserRole } from "../../../core/system/commands/stelis-commands.js";
import { HttpError } from "./errors.js";

export interface AccessOptions {
  roles?: UserRoles;
  token?: string;
  tokenOnly?: boolean;
}

export interface AccessRequest {
  url: string;
  headers: Headers;
}

export type AccessOf = (request: AccessRequest) => Promise<Access>;

export function requestAccess(
  { roles, token, tokenOnly }: AccessOptions = {},
  queries?: Queries,
): AccessOf {
  const machine =
    token === undefined || token === "" ? undefined : tokenCheck(token);
  const carriesToken = (request: AccessRequest) => {
    const bearer = bearerOf(request.headers.get("authorization"));
    return machine !== undefined && bearer !== undefined && machine(bearer);
  };
  if (roles === undefined) {
    if (tokenOnly !== true) {
      return async () => FULL_ACCESS;
    }
    return async (request) => {
      if (carriesToken(request)) {
        return FULL_ACCESS;
      }
      throw new HttpError(
        401,
        "unauthenticated",
        "This API has no `roles`, so it answers only requests that carry STELIS_TOKEN.",
      );
    };
  }
  const byRole = new Map(
    Object.entries(roles).map(([role, entries]) => [
      role,
      roleAccess(role, entries),
    ]),
  );
  return async (request) => {
    if (carriesToken(request)) {
      return FULL_ACCESS;
    }
    const role = await roleOf(request, queries);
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

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function tokenCheck(expected: string): (token: string) => boolean {
  const wanted = digest(expected);
  return (token) => timingSafeEqual(digest(token), wanted);
}

export function bearerOf(
  authorization: string | null | undefined,
): string | undefined {
  const match = /^Bearer (.+)$/i.exec(authorization ?? "");
  return match?.[1]?.trim() || undefined;
}

async function roleOf(
  request: AccessRequest,
  queries: Queries | undefined,
): Promise<string | undefined> {
  if (queries === undefined) {
    return undefined;
  }
  try {
    const { role } = await queries.query(
      ReadUserRole.create({
        url: request.url,
        headers: Object.fromEntries(request.headers),
      }),
    );
    return role;
  } catch {
    return undefined;
  }
}
