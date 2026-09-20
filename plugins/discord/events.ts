import { event } from "stelisjs/events";
import { messagePayload } from "./schemas.js";

export const MessageReceived = event("discord.MessageReceived", messagePayload);
export const MessageSent = event("discord.MessageSent", messagePayload);
