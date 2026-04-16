export interface Process {
  id: number;
  name: string;
  rn: number[]; // Request Number array
  status: 'idle' | 'requesting' | 'in_cs' | 'releasing';
}

export interface Token {
  ln: number[]; // Last satisfied request number array
  q: number[]; // Queue of process IDs
}

export interface Message {
  id: string;
  from: number;
  to: number;
  type: 'request' | 'token';
  payload: any;
  progress: number; // 0 to 1
}

export interface SimulationState {
  numProcesses: number;
  processes: Process[];
  token: Token;
  tokenHolder: number | null; // null if token is in transit
  inCS: number | null;
  messages: Message[];
  logs: string[];
  isPaused: boolean;
  speed: number;
  stepMode: boolean;
}
