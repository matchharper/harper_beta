// career-i18n-skip-file: Internal developer model controls.
import { ChevronDown } from "lucide-react";
import { MuteButton } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerTextChatModelStore } from "@/store/useCareerTextChatModelStore";
import {
  resolveCareerTextChatModel,
  type CareerTextChatModelId,
} from "@/lib/career/textChatModelConfig";
import {
  CLAUDE_MODEL,
  CLAUDE_HAIKU_MODEL,
  GPT_6_LUNA_MODEL,
  GPT_61_TERRA_MODEL,
  GPT_62_SOL_MODEL,
  GPT_62_SOL_ULTRAFAST_MODEL,
  OPENROUTER_DEEPSEEK_V41_FLASH_1214_MODEL,
  OPENROUTER_GEMINI_38_FLASH_MODEL,
  OPENROUTER_GEMINI_4_HYDROGEN_MODEL,
  OPENROUTER_GEMINI_4_NEON_MODEL,
  OPENROUTER_GLM_53_FLASH_MODEL,
  OPENROUTER_GLM_54_MODEL,
  OPENROUTER_KIMI_K31_PRO_MODEL,
  OPENROUTER_MUSE_EMBER_11_MODEL,
  OPENROUTER_MUSE_EMBER_MODEL,
  OPENROUTER_MUSE_SPARK_13_MODEL,
  OPENROUTER_MUSE_WONDER_MODEL,
  OPENROUTER_QWEN_4_MAX_MODEL,
  ANTHROPIC_CHAT_PRESETS,
  OPENAI_CHAT_PRESETS,
  OPENROUTER_CHAT_PRESETS,
} from "@/lib/llm/modelConfig";
import { getLlmModelPricing } from "@/lib/llm/pricing";

const presets = [
  ...OPENAI_CHAT_PRESETS,
  ...OPENROUTER_CHAT_PRESETS,
  ...ANTHROPIC_CHAT_PRESETS,
];

const openAIModels = [
  { value: GPT_61_TERRA_MODEL, label: "GPT-6.1 Terra" },
  { value: GPT_62_SOL_MODEL, label: "GPT-6.2 Sol" },
  { value: GPT_62_SOL_ULTRAFAST_MODEL, label: "GPT-6.2 Sol · Ultrafast" },
  { value: GPT_6_LUNA_MODEL, label: "GPT-6 Luna" },
] as const;

const anthropicModels = [
  { value: CLAUDE_MODEL, label: "Sonnet 5.5" },
  { value: CLAUDE_HAIKU_MODEL, label: "Haiku 5.5" },
] as const;

const openRouterModels = [
  { value: OPENROUTER_GEMINI_4_NEON_MODEL, label: "Gemini 4 Neon" },
  { value: OPENROUTER_GEMINI_4_HYDROGEN_MODEL, label: "Gemini 4 Hydrogen" },
  { value: OPENROUTER_GEMINI_38_FLASH_MODEL, label: "Gemini 3.8 Flash" },
  {
    value: OPENROUTER_DEEPSEEK_V41_FLASH_1214_MODEL,
    label: "DeepSeek V4.1 Flash 1214",
  },
  { value: OPENROUTER_MUSE_WONDER_MODEL, label: "Muse Wonder" },
  { value: OPENROUTER_MUSE_SPARK_13_MODEL, label: "Muse Spark 1.3" },
  { value: OPENROUTER_MUSE_EMBER_MODEL, label: "Muse Ember" },
  { value: OPENROUTER_MUSE_EMBER_11_MODEL, label: "Muse Ember 1.1 (free)" },
  { value: OPENROUTER_GLM_54_MODEL, label: "GLM 5.4" },
  { value: OPENROUTER_GLM_53_FLASH_MODEL, label: "GLM 5.3 Flash" },
  { value: OPENROUTER_KIMI_K31_PRO_MODEL, label: "Kimi K3.1 Pro" },
  { value: OPENROUTER_QWEN_4_MAX_MODEL, label: "Qwen4 Max" },
] as const;

const modelGroups = [
  { name: "OpenAI", models: openAIModels },
  { name: "Anthropic", models: anthropicModels },
  { name: "OpenRouter", models: openRouterModels },
];

const models = [...openAIModels, ...anthropicModels, ...openRouterModels];

function formatPrice(inputUsd: number, outputUsd: number) {
  const usd = (value: number) =>
    `$${value.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })}`;
  return `Input ${usd(inputUsd)} · Output ${usd(outputUsd)}`;
}

function ModelPrice({ model }: { model: string }) {
  const price = getLlmModelPricing(model);
  return (
    <div className="mt-4 text-xs" aria-live="polite">
      <div className="mb-1 text-neutral-muted">비용 (100만 토큰당)</div>
      <div>
        {price
          ? formatPrice(price.inputUsdPerMtok, price.outputUsdPerMtok)
          : "등록된 가격 없음"}
      </div>
      {price?.longContextThresholdTokens &&
      price.longContextInputUsdPerMtok !== undefined &&
      price.longContextOutputUsdPerMtok !== undefined ? (
        <div className="mt-0.5 text-neutral-muted">
          {`입력이 ${price.longContextThresholdTokens.toLocaleString("en-US")}토큰을 넘으면 ${formatPrice(
            price.longContextInputUsdPerMtok,
            price.longContextOutputUsdPerMtok
          )}`}
        </div>
      ) : null}
    </div>
  );
}

export default function CareerTextModelPicker() {
  const model = useCareerTextChatModelStore((state) => state.model);
  const setModel = useCareerTextChatModelStore((state) => state.setModel);
  const logEvent = useCareerLogEvent();
  const preset = presets.find((option) => option.id === model);
  const family = preset?.tierModel ?? model;
  const label = models.find((option) => option.value === family)?.label ?? family;
  const resolved = resolveCareerTextChatModel(model);
  const effort =
    preset?.effort ??
    resolved.openAIResponsesReasoningEffort ??
    resolved.chatCompletionReasoningEffort;
  const efforts = presets.filter((option) => option.tierModel === family);
  function select(value: CareerTextChatModelId) {
    logEvent("click_home_dev_text_model", { model: value });
    setModel(value);
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <MuteButton aria-label="Text LLM 선택">
          {label}
          {effort ? ` · ${effort}` : ""}
          <ChevronDown aria-hidden className="size-3.5" />
        </MuteButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        className="max-h-[var(--radix-popover-content-available-height)] w-[min(360px,calc(100vw-32px))] overflow-y-auto p-3"
      >
        {modelGroups.map((group) => (
          <fieldset key={group.name} className="mt-3 first:mt-0">
            <legend className="mb-2 text-xs text-neutral-muted">
              {group.name}
            </legend>
            <div className="grid grid-cols-2 gap-1.5">
              {group.models.map((option) => (
                <MuteButton
                  key={option.value}
                  aria-pressed={family === option.value}
                  variant={family === option.value ? "dark" : "neutral"}
                  className="justify-start whitespace-normal text-left"
                  onClick={() =>
                    select(
                      presets.find(
                        (p) =>
                          p.tierModel === option.value && p.effort === effort
                      )?.id ?? option.value
                    )
                  }
                >
                  {option.label}
                </MuteButton>
              ))}
            </div>
          </fieldset>
        ))}
        <ModelPrice model={family} />
        {effort ? (
          <fieldset className="mt-4">
            <legend className="mb-2 text-xs text-neutral-muted">
              Reasoning effort
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {efforts.length ? (
                efforts.map((option) => (
                  <MuteButton
                    key={option.id}
                    aria-pressed={effort === option.effort}
                    variant={effort === option.effort ? "dark" : "neutral"}
                    onClick={() => select(option.id)}
                  >
                    {option.effort}
                  </MuteButton>
                ))
              ) : (
                <MuteButton aria-pressed disabled variant="neutral">
                  {effort}
                </MuteButton>
              )}
            </div>
          </fieldset>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
