// The one frame on `/api/events/stream` that is not a log event: the marker the
// server writes when history is exhausted and the stream has gone live. A client
// folding the log has no other way to tell a still-replaying projection from an
// up-to-date one.
//
// Lives here rather than beside the route because the browser client reads it
// too, and this module has no imports to drag into a bundle.
export const SSE_CAUGHT_UP = "caught-up";
