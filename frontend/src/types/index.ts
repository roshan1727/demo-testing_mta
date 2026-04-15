// ── User ────────────────────────────────────────────────────────────────────
export interface IUser {
  firstname: string;
  lastname: string;
  email: string;
  name: string;
  displayName: string;
}

// ── History ──────────────────────────────────────────────────────────────────
export interface IHistoryEntry {
  id: string;
  header: string;
  history: IConversationMessage[];
  files?: IAttachedFile[];
}

export interface IConversationMessage {
  question: string;
  result: string;
  created_at: string;
}

export interface IAttachedFile {
  file_name: string;
  file_size: number;
  uploaded_at: string;
}

// ── Chat ─────────────────────────────────────────────────────────────────────
export interface IChatBubble {
  id: string;
  role: "user" | "bot" | "error";
  text: string;
  timestamp?: string;
}

// ── Agent Cards ───────────────────────────────────────────────────────────────
export interface IAgent {
  id: string;
  name: string;
  description: string;
  version: string;
  capabilities: string[];
  skills: string[];
  expanded: boolean;
  visibleCapabilities: string[];
  visibleSkills: string[];
}

// ── Observability ─────────────────────────────────────────────────────────────
export interface IMonitorMessage {
  title?: string;
  iflow_display?: string;
  status: string;
  statusText?: string;
  statusState?: string;
  errorMessage?: string;
  log_start?: string;
  updatedAt?: string;
  duration?: string;
  relative_time?: string;
  errorTitle?: string;
  diagnosis?: string;
  recommendation?: string;
  confidence?: string;
  fixSteps?: string[];
  message_guid?: string;
  message_type?: string;
  artifact_id?: string;
  properties?: IMessageProperties;
  // Detail fields flattened on selection
  error_type?: string;
  log_end?: string;
  error_message?: string;
  proposed_fix?: string;
  confidence_display?: string;
  affected_component?: string;
  can_generate_fix?: boolean;
  has_rca?: boolean;
  message_id?: string;
  correlation_id?: string;
  sender?: string;
  receiver?: string;
  iflow_name?: string;
}

export interface IMessageProperties {
  message?: {
    message_id?: string;
    correlation_id?: string;
    sender?: string;
    receiver?: string;
    interface_iflow?: string;
  };
  adapter?: Record<string, string>;
  businessContext?: Record<string, string>;
  artifact?: Record<string, string>;
}

export interface IFilterState {
  statuses: string[];
  types: string[];
  artifacts: string[];
  dateFrom: string;
  dateTo: string;
  idQuery: string;
  searchQuery: string;
}

// ── Test Suite ────────────────────────────────────────────────────────────────
export interface ITestExecution {
  http_method?: string;
  message_id?: string;
  message_logs?: string;
  payload?: unknown;
  headers?: Record<string, string>;
}

export interface ITestLog {
  id: string;
  initiatedUser: string;
  initiatedTime: string;
  prompt: string;
  execution: string;
  payload?: unknown;
  operation?: string;
  executions: ITestExecution[];
}

// ── Migration Wizard ──────────────────────────────────────────────────────────
export type FileSource = "CODEFILE" | "ERROR";

export interface IUploadedFile {
  fileId: string;
  fileName: string;
  fileType: string;
  fileSizeKB: string;
  lastModified: string;
  source: FileSource;
}

// ── PIPO ──────────────────────────────────────────────────────────────────────
export interface IPipoDetail {
  name: string;
  issue: string;
}
