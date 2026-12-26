export type RecipePickerIntent = "replace_set" | "refine_set" | "add_to_set";

export type RecipePickerCard = {
  recipeId: string;
  title: string;
  imageUrl: string | null;
  previewImageUrl: string | null;
  siteName: string | null;
  shortDescription: string | null;
  matchedReasons: string[];
  isPinned: boolean;
  averageRating: number | null;
  reviewCount: number;
};

export const RECIPE_PICKER_PROMPT_MAX_LENGTH = 500;

export type RecipePickerRequest = {
  prompt: string;
  /** Null starts a new chat, which is only saved once it has a reply. */
  conversationId?: string | null;
  currentSetRecipeIds: string[];
  pinnedRecipeIds: string[];
  activeRecipeId?: string | null;
};

export type RecipePickerResponse = {
  conversationId: string | null;
  activeMessageId: string | null;
  recipes: RecipePickerCard[];
  pinnedRecipeIds: string[];
  activeIndex: number;
  requiresAiSetup: boolean;
  messages: RecipePickerChatMessage[];
  threadSummaries: RecipePickerConversationSummary[];
};

export type RecipePickerInlineRecipeRef = {
  recipeId: string;
  label: string;
};

export type RecipePickerMessageSegment =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "recipe";
      recipeId: string;
      label: string;
    };

export type RecipePickerChatMessage = {
  messageId: string;
  role: "user" | "assistant" | "system";
  segments: RecipePickerMessageSegment[];
  recipeSnapshot: RecipePickerCard[] | null;
  pinnedRecipeIds: string[];
  activeRecipeId: string | null;
  suggestedPrompts: string[];
};

export type RecipePickerConversationSummary = {
  conversationId: string;
  title: string;
};
