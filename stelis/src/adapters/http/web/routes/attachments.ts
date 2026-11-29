import type { BucketAttachments } from "../../../../core/bots/services/bucket-attachments.js";
import {
  sendChatUpload,
  type ChatUploadDeps,
} from "../../../../core/bots/services/chat-upload.js";
import type { ChatUpload } from "../../../../core/bots/services/chat-service.js";
import { UploadRefused } from "../../../../core/bots/errors/bot-errors.js";
import type {
  AttachmentSource,
  AttachmentWriter,
} from "../../../../core/bots/ports/attachments.js";
import { HttpError } from "../errors.js";
import { waitTimeout } from "../parse.js";
import { json, type ApiRoute, type RouteCall } from "../web-routes.js";

const FORM_FIELDS_BYTES = 1 << 20;

export interface AttachmentRoutesDeps {
  files: AttachmentWriter;
}

export interface UploadRoutesDeps extends Omit<ChatUploadDeps, "files"> {
  files: Pick<
    BucketAttachments,
    "write" | "remove" | "file" | "maxFileSize" | "maxFiles"
  >;
}

export function attachmentRoutes({ files }: AttachmentRoutesDeps): ApiRoute[] {
  return [
    {
      method: "GET",
      path: "/api/attachments/:attachmentId",
      async handle(call) {
        await fullAccess(call);
        const bytes = await files.read(call.params["attachmentId"]!);
        return new Response(bytes as Uint8Array<ArrayBuffer>, {
          headers: { "content-type": "application/octet-stream" },
        });
      },
    },
  ];
}

export function uploadRoutes(deps: UploadRoutesDeps): ApiRoute[] {
  const { files } = deps;
  return [
    {
      method: "POST",
      path: "/api/channels/:id/messages",
      async handle(call) {
        await fullAccess(call);
        const params = call.url.searchParams;
        const threadId = params.get("threadId") ?? undefined;
        const timeoutMs = waitTimeout(params.get("timeoutMs") ?? undefined);
        return json(
          await sendChatUpload(
            deps,
            call.params["id"]!,
            await readUploadForm(call.request, files),
            {
              ...(threadId === undefined ? {} : { threadId }),
              signal: AbortSignal.any([
                call.request.signal,
                AbortSignal.timeout(timeoutMs),
              ]),
            },
          ),
          202,
        );
      },
    },
    {
      method: "POST",
      path: "/api/attachments",
      async handle(call) {
        await fullAccess(call);
        const upload = await readUploadForm(call.request, files);
        const sources: AttachmentSource[] = [];
        for await (const source of upload.files) {
          sources.push(source);
        }
        if (sources.length === 0) {
          throw new UploadRefused("Attach at least one file.");
        }
        return json({ attachments: await files.write(sources) }, 201);
      },
    },
    {
      method: "GET",
      path: "/api/channels/:id/attachments/:attachmentId",
      async handle(call) {
        await fullAccess(call);
        const { bytes, filename, mediaType } = await files.file(
          call.params["attachmentId"]!,
        );
        return new Response(bytes as Uint8Array<ArrayBuffer>, {
          headers: {
            "content-type": mediaType,
            "x-content-type-options": "nosniff",
            "content-disposition": contentDisposition(filename),
          },
        });
      },
    },
  ];
}

async function fullAccess(call: RouteCall): Promise<void> {
  if ((await call.access()).role !== undefined) {
    throw new HttpError(
      403,
      "forbidden",
      "This route is closed to user roles.",
    );
  }
}

async function readUploadForm(
  request: Request,
  limits: Pick<AttachmentWriter, "maxFileSize" | "maxFiles">,
): Promise<ChatUpload> {
  if (
    !/^multipart\/form-data\s*(;|$)/i.test(
      request.headers.get("content-type") ?? "",
    )
  ) {
    throw new HttpError(
      400,
      "invalid_body",
      "Expected a multipart/form-data body.",
    );
  }
  const largest = limits.maxFiles * limits.maxFileSize + FORM_FIELDS_BYTES;
  if (Number(request.headers.get("content-length") ?? 0) > largest) {
    throw new UploadRefused(`The upload exceeds ${largest} bytes.`, {
      tooLarge: true,
    });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new UploadRefused("Invalid multipart body.");
  }
  let content = "";
  const files: File[] = [];
  for (const [name, value] of form) {
    if (typeof value !== "string") {
      files.push(value);
    } else if (name === "content") {
      content = value;
    } else {
      throw new UploadRefused("Only the content field is supported.");
    }
  }
  if (files.length > limits.maxFiles) {
    throw new UploadRefused(`At most ${limits.maxFiles} files are allowed.`, {
      tooLarge: true,
    });
  }
  return {
    content,
    files: (async function* () {
      for (const file of files) {
        yield {
          filename: file.name,
          mediaType: file.type,
          open: async () =>
            (async function* () {
              yield new Uint8Array(await file.arrayBuffer());
            })(),
        };
      }
    })(),
  };
}

function contentDisposition(filename: string): string {
  const plain = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}
