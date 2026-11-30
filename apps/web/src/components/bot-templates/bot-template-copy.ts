import type { BotTemplate } from "@rakazo/contracts";

export type BotTemplateCopy = Pick<BotTemplate, "name" | "summary" | "sample">;

/**
 * Every template in this deployment is Thai-native: the server's values are shown
 * verbatim in every UI language, so there is nothing to translate here.
 */
export function useBotTemplateCopy(): (template: BotTemplate) => BotTemplateCopy {
  return (template) => ({
    name: template.name,
    summary: template.summary,
    sample: template.sample,
  });
}
