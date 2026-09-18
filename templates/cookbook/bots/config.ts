// Shared by the bot registration and browser UI. Names are not translated.
export const botConfig = {
  id: "cookbook",
  name: "Guesteau",
  avatar: new URL("./guesteau.svg", import.meta.url).href,
};

export const templateBotConfig = {
  id: "template",
  name: "ProgrammerBot",
  description: "Ask me to change the cookbook's design, features, workflows or documentation.",
  avatar: new URL("./programmer.svg", import.meta.url).href,
};
