import { chatNavigation } from "../core/system/ui/chat-navigation.js";
import { createSystemStore } from "./store.js";

export const chatStore = createSystemStore(chatNavigation);
