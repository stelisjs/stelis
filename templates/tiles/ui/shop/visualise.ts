import { VISUALISER } from "../../events/schema.ts";

async function post<T>(url: string, body?: FormData | object): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(url, {
    method: "POST",
    headers: form || body === undefined ? undefined : { "content-type": "application/json" },
    body: form ? body : body && JSON.stringify(body),
  });
  const json = (await response.json()) as T & { error?: { message: string } };
  if (!response.ok) throw new Error(json.error?.message ?? `${response.status}`);
  return json;
}

export async function openRoom(server: string): Promise<string> {
  return (await post<{ chatId: string }>(`${server}/api/bots/${VISUALISER}/chats`)).chatId;
}

export async function ask(server: string, chatId: string, content: string, photo?: File) {
  const form = new FormData();
  form.append("content", content);
  if (photo) form.append("files", photo);
  await post(`${server}/api/chats/${chatId}/messages`, photo ? form : { content });
}
