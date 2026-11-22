import { uuidv7 } from "uuidv7";
import { Id } from "../../events/schema.ts";

const CLIENT = "plocica_client";
const ENQUIRY = "plocica_enquiry";
const YEAR = 365 * 24 * 60 * 60;

const valid = (id: string | null | undefined): id is string =>
  Id.safeParse(id).success;

export function clientId(): string {
  const known = document.cookie
    .split("; ")
    .find((pair) => pair.startsWith(`${CLIENT}=`))
    ?.slice(CLIENT.length + 1);
  if (valid(known)) {
    return known;
  }
  const id = uuidv7();
  document.cookie = `${CLIENT}=${id}; path=/; max-age=${YEAR}; samesite=lax`;
  return id;
}

export function openEnquiry(): string {
  const known = localStorage.getItem(ENQUIRY);
  if (valid(known)) {
    return known;
  }
  const id = uuidv7();
  localStorage.setItem(ENQUIRY, id);
  return id;
}

export function closeEnquiry(): void {
  localStorage.removeItem(ENQUIRY);
}
