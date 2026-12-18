import type {
  AgentStep,
  DecisionRecord,
  DemoRun,
  DemoSlug,
  DurationS,
  El,
  Perception,
  ReplayInfo,
  RunSession,
  Viewport,
} from '@/lib/contracts';

/** 0-indexed step mapping to STEP_LABELS: Goal, Capture, Bet, Reveal, Agent Lab, Review, Export */
export type StepIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type UploadImageMeta = {
  fileName: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
};

export type ActiveDemoState = {
  slug: DemoSlug;
  run: DemoRun;
  guided: boolean;
  recordedSetMode: 'llm' | 'offline';
};

export type VariantPerceptionsMap = Record<string, Perception>;
export type VariantElementsMap = Record<string, El[]>;

export type CaptureErrorBanner = {
  code: string;
  message: string;
  suggestUpload?: boolean;
  suggestDemo?: boolean;
};

export type HudSummary = {
  llmCalls: number;
  maxLlmCalls: number;
  tokens: number;
  model: string;
  offline: boolean;
  offlineRounds: number;
  offlineReason?: string;
  costEur: number;
  attentionModel: string;
  replay: ReplayInfo | null;
  hasAgentActivity: boolean;
};

export type ExportArtifact = {
  css: string;
  textChanges: { elId: string; from: string; to: string }[];
  record: DecisionRecord;
  recordJson: string;
  markdown: string;
  shortHash: string;
  fullHash: string;
  integrityOk: boolean;
};

export type PerceptionCache = Partial<Record<Viewport, Partial<Record<DurationS, Perception>>>>;

export type AppRunContext = {
  session: RunSession;
  demo: ActiveDemoState | null;
  uploadMeta: UploadImageMeta | null;
  agentSteps: AgentStep[];
  variantPerceptions: VariantPerceptionsMap;
  variantElements: VariantElementsMap;
};
