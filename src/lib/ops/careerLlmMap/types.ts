export type MapComponent = {
  id: string;
  title: string;
  summary: string;
  text: string;
  source: string;
  kind: string;
  group: string;
  key?: string;
  cacheable?: boolean;
  inputType: string;
  members?: string[];
  when?: string;
  fixedPart?: string;
  dataPart?: string;
};
export type MapNode = {
  kind: string; title: string; mode?: string; prompt?: string;
  extra?: string[]; books?: string[]; tools?: string[]; directTools?: string[];
  note?: string; noTools?: boolean; eventData?: string;
};
export type MapScenario = {
  id: string; title: string; group: number; nodes: MapNode[];
  gate: string; source: string; commonBackground?: boolean;
};
export type MapCall = {
  rows: {id: string; label: string; child?: boolean}[];
  tools: string[]; mode: string; note: string; diff: string[];
  cacheEnds: string[];
  cacheToolNames: string[];
};
/** The "개선안" mode: research_notes/harper-agent-redesign as authored data. */
export type MapRedesign = {
  tools: string[];
  /** Situational guides of today's main call: the fact that stays and the skill that holds the method. */
  extras: Record<string, {label?: string; fact?: string; skill?: string}>;
  /** Separate model calls: kept, gone, folded into Harper, or moved to Harper's own run. */
  aux: Record<string, {fate: string; note: string; skill?: string}>;
  scenarios: Record<string, {event?: string; bundle?: string; skills?: string[]; note?: string}>;
};
export type CareerLlmMap = {
  revision: string;
  redesign: MapRedesign;
  captured: string;
  defaultModel: string;
  scheduledModel: string;
  components: Record<string, MapComponent>;
  plans: Record<string, string[]>;
  calls: Record<string, MapCall>;
  scenarios: MapScenario[];
  groups: string[];
  inputTypes: Record<string, {label: string; description: string}>;
  unavailable: string[];
};
export type CareerLlmMapResponse = {revision: string; manifest: CareerLlmMap; document: string};
/** One talent's current text-chat input, keyed like the map's prompt blocks. */
export type CareerLlmMapExample = {
  email: string;
  conversationId: string;
  builtAt: string;
  blocks: {key: string; text: string}[];
  history: string;
};
