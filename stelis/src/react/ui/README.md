# Chat components

These components adapt [shadcn/ui](https://ui.shadcn.com/docs/components) under the included MIT license. They retain the New York styling and use [Base UI primitives](https://ui.shadcn.com/docs/components/base/dialog) for shadow-aware keyboard navigation, focus, and dismissal.

Local changes:

- Relative ESM imports work in the published `stelisjs/react` package.
- Tailwind classes use the `st:` prefix.
- Every portal uses the container provided by `ChatShadow`; none falls back to the host document.
- Only the components used by chat are included.

`../shadcn.css` defines the theme and reset. `../chat.css` owns the chat layout. `pnpm build` compiles both and xterm's CSS into an embedded stylesheet inside each chat shadow root. The build supplies Tailwind's non-inheriting property defaults locally because browsers do not register `@property` inside shadow roots. The build also resolves root-relative units to the widget’s own design scale and applies theme tokens to its private container, so host font sizes and inherited CSS variables cannot resize the controls. Consumers need neither Tailwind nor a CSS import. `stelisjs/react/chat.css` is an empty stylesheet, so existing imports resolve.
