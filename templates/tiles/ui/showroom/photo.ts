import before from "./images/primjer-prije.jpg";

export const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

export interface Photo {
  url: string;
  file?: File;
  sent: boolean;
}

export const samplePhoto: Photo = { url: before, sent: false };

export async function fileOf(photo: Photo): Promise<File> {
  if (photo.file) {
    return photo.file;
  }
  const blob = await (await fetch(photo.url)).blob();
  return new File([blob], "primjer.jpg", { type: blob.type });
}
