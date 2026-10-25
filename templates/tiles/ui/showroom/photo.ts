export const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

export interface Photo {
  file: File;
  url: string;
  sent: boolean;
}
