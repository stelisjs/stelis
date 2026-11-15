export function remote(id = "90", extra: Record<string, unknown> = {}) {
  return {
    id,
    filename: "../note.txt",
    size: 5,
    url: `https://cdn.discordapp.com/attachments/42/${id}/note.txt?hm=secret-signature`,
    ...extra,
  };
}
