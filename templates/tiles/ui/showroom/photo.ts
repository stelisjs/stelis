import type { Render } from "./renders.ts";
import after from "./images/primjer-poslije.jpg";
import before from "./images/primjer-prije.jpg";

export const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

export interface Photo {
  url: string;
  file?: File;
  sent: boolean;
}

export const SAMPLE: Render = { id: "primjer", before, after };

export const samplePhoto: Photo = { url: before, sent: false };

export async function fileOf(photo: Photo): Promise<File> {
  if (photo.file) return photo.file;
  const blob = await (await fetch(photo.url)).blob();
  return new File([blob], "primjer.jpg", { type: blob.type });
}
