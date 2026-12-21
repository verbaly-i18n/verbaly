// what each coding agent sets in the commands it runs, and never in the terminal of a person
export const SET_BY_AGENTS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CURSOR_AGENT',
  'CODEX_SANDBOX',
  'CODEX_CI',
  'CODEX_THREAD_ID',
  'GEMINI_CLI',
  'COPILOT_CLI',
  'OPENCODE',
  'ANTIGRAVITY_AGENT',
  'AUGMENT_AGENT',
];

type Env = Record<string, string | undefined>;

// a coding agent is running this command: what it prints ends in a conversation
export const isAgent = (env: Env = process.env): boolean =>
  SET_BY_AGENTS.some((name) => Boolean(env[name]));
