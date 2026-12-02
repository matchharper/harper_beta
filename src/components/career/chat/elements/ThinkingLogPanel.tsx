import { ChatThinkingLogPanel } from "@/components/chat/ChatThinkingLogPanel";
import type { CareerTurnEvent, CareerTurnToolCall } from "@/lib/career/turnDisplay";
import CareerMessageBubble from "../CareerMessageBubble";
import { useCareerT } from "@/i18n/useCareerT";
import { memo } from "react";

const SHOW_TOOL_CALLS = process.env.NODE_ENV === "development";

/** Local development: tool name, colored and numbered by the model response
 * that called it, so calls made together read as one group. */
/** Local development: how long a line took. A tool line that recorded its end (endedAt) shows its own time, and the
 * model's thinking before the next line shows as its own "생각" line. Older lines recorded only their start, so they
 * last until the next line starts (or the reply ends) and include that thinking. */
function seconds(from?: string, to?: string) {
  const start = from ? Date.parse(from) : NaN, end = to ? Date.parse(to) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const value = (end - start) / 1000;
  return value < 10 ? `${value.toFixed(1)}s` : `${Math.round(value)}s`;
}

function DurationBadge({ value }: { value: string | null }) {
  return value ? <span className="ml-1.5 font-mono text-xs text-neutral-400">{value}</span> : null;
}

function ToolCallBadge({ tool }: { tool: CareerTurnToolCall }) {
  return (
    <span
      className="mr-1.5 font-mono text-xs font-medium"
      style={{ color: `hsl(${(tool.call * 137) % 360} 70% 40%)` }}
    >
      #{tool.call} {tool.name}
    </span>
  );
}

type ThinkingLogPanelProps = {
  active?: boolean;
  completedAt?: string;
  logs: string[];
  events?: CareerTurnEvent[];
  startedAt?: string;
};

export const ThinkingLogPanel = memo(function ThinkingLogPanel({
  active = false,
  completedAt,
  logs,
  events,
  startedAt,
}: ThinkingLogPanelProps) {
  const t = useCareerT();
  // The last line is still running while the reply is: no length for it yet.
  const lastEnd = active ? undefined : completedAt;
  const lineSeconds = (index: number) =>
    SHOW_TOOL_CALLS && events ? seconds(events[index].createdAt, events[index].endedAt ?? events[index + 1]?.createdAt ?? lastEnd) : null;
  /** After the last tool of one model response: the time from its calls' end to the next line (the model's next step). */
  const thoughtAfter = (index: number) => {
    if (!SHOW_TOOL_CALLS || !events) return null;
    const event = events[index], next = events[index + 1];
    if (!event.tool || !event.endedAt || next?.tool?.call === event.tool.call) return null;
    const group = events.filter(other => other.tool?.call === event.tool!.call);
    if (group.some(other => !other.endedAt)) return null;
    const ended = group.map(other => other.endedAt!).sort().at(-1);
    return seconds(ended, next?.createdAt ?? lastEnd);
  };
  const firstThought = SHOW_TOOL_CALLS && events?.length ? seconds(startedAt, events[0].createdAt) : null;
  const entries = events?.length
    ? [
        ...(firstThought
          ? [{ id: "dev:first-thought", label: "생각", suffix: <DurationBadge value={firstThought} /> }]
          : []),
        ...events.flatMap((event, index) => [{
          id: event.id,
          label: event.text,
          badge: SHOW_TOOL_CALLS && event.tool ? <ToolCallBadge tool={event.tool} /> : undefined,
          suffix: SHOW_TOOL_CALLS ? <DurationBadge value={lineSeconds(index)} /> : undefined,
          content: event.kind === "message" ? (
            <div className="min-w-0 flex-1">
              {SHOW_TOOL_CALLS && lineSeconds(index) ? <DurationBadge value={lineSeconds(index)} /> : null}
              <CareerMessageBubble
                isUser={false}
                message={{
                  createdAt: startedAt ?? "",
                  id: event.id,
                  role: "assistant",
                  content: event.text,
                  messageType: "chat",
                }}
              />
            </div>
          ) : undefined,
        }, ...(thoughtAfter(index)
          ? [{ id: `dev:thought:${event.id}`, label: "생각", suffix: <DurationBadge value={thoughtAfter(index)} /> }]
          : [])]),
      ]
    : logs;
  return (
    <ChatThinkingLogPanel
      active={active}
      completedAt={completedAt}
      hasToolWork={entries.length > 0}
      liveLine
      statusLabel={
        active
          ? // Shown while no step is running: before the first step, or after
            // Harper has spoken and is deciding what to do next.
            entries.length === 0
            ? t("career.chat.live.thinking", "생각하는 중")
            : t("career.chat.live.next_step", "다음 할 일을 정하는 중")
          : entries.length === 0
            ? "Thought"
            : undefined
      }
      logs={entries}
      startedAt={startedAt}
    />
  );
});
