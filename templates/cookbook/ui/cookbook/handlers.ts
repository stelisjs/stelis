import {
  defineUiHandler,
  type PendingCommand,
  type UiHandlerContext,
} from "stelisjs/events";
import {
  ChangeLanguage,
  ChooseLanguage,
  ChoosePantryTab,
  ClosePanel,
  MarkImageBroken,
  OpenChannel,
  OpenPantry,
  OpenRecipe,
  ReadLocation,
  SearchIngredients,
  SetStock,
  ShowImage,
  TurnPage,
  UpdatePantry,
} from "../../commands/commands.ts";
import {
  ChatShown,
  ImageBroken,
  ImageShown,
  IngredientsSearched,
  LanguageRejected,
  LanguageRequested,
  PageTurned,
  PanelClosed,
  PantryShown,
  PantryTabChosen,
  StockRejected,
  StockRequested,
} from "../../events/events.ts";

const readPage = () =>
  Number(/^#\/(\d+)$/.exec(window.location.hash)?.[1] ?? 0);

async function turn(page: number, { emit }: UiHandlerContext) {
  if (readPage() !== page) {
    window.location.hash = page === 0 ? "" : `/${page}`;
  }
  await emit(PageTurned.create({ page }));
}

async function accepted(
  sendCommand: UiHandlerContext["sendCommand"],
  command: PendingCommand,
) {
  const outcome = await sendCommand(command).catch(() => undefined);
  return outcome?.status === "done";
}

export const readLocation = defineUiHandler({
  trigger: ReadLocation,
  handler: async (_, { emit }) => {
    await emit(PageTurned.create({ page: readPage() }));
  },
});

export const turnPage = defineUiHandler({
  trigger: TurnPage,
  handler: ({ payload }, context) => turn(payload.page, context),
});

export const openRecipe = defineUiHandler({
  trigger: OpenRecipe,
  handler: async ({ payload }, context) => {
    await turn(payload.page, context);
    await context.emit(PanelClosed.create({}));
  },
});

export const openChat = defineUiHandler({
  trigger: OpenChannel,
  handler: async (_, { emit }) => {
    await emit(ChatShown.create({}));
  },
});

export const openPantry = defineUiHandler({
  trigger: OpenPantry,
  handler: async ({ payload }, { emit }) => {
    await emit(PantryShown.create({ tab: payload.tab }));
  },
});

export const closePanel = defineUiHandler({
  trigger: ClosePanel,
  handler: async (_, { emit }) => {
    await emit(PanelClosed.create({}));
  },
});

export const choosePantryTab = defineUiHandler({
  trigger: ChoosePantryTab,
  handler: async ({ payload }, { emit }) => {
    await emit(PantryTabChosen.create({ tab: payload.tab }));
  },
});

export const searchIngredients = defineUiHandler({
  trigger: SearchIngredients,
  handler: async ({ payload }, { emit }) => {
    await emit(IngredientsSearched.create({ query: payload.query }));
  },
});

export const showImage = defineUiHandler({
  trigger: ShowImage,
  handler: async ({ payload }, { emit }) => {
    await emit(ImageShown.create({ index: payload.index }));
  },
});

export const markImageBroken = defineUiHandler({
  trigger: MarkImageBroken,
  handler: async ({ payload }, { emit }) => {
    await emit(ImageBroken.create({ image: payload.image }));
  },
});

export const chooseLanguage = defineUiHandler({
  trigger: ChooseLanguage,
  handler: async ({ payload }, { emit, sendCommand }) => {
    await emit(LanguageRequested.create({ language: payload.language }));
    if (
      !(await accepted(
        sendCommand,
        ChangeLanguage.create({ language: payload.language }),
      ))
    ) {
      await emit(LanguageRejected.create({}));
    }
  },
});

export const setStock = defineUiHandler({
  trigger: SetStock,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const { id } = payload.item;
    await emit(StockRequested.create({ id }));
    if (
      !(await accepted(
        sendCommand,
        UpdatePantry.create({ items: [payload.item] }),
      ))
    ) {
      await emit(StockRejected.create({ id }));
    }
  },
});
