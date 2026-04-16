/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Play, Pause, RotateCcw, FastForward, 
  Settings, Info, Activity, Database, 
  ChevronRight, AlertCircle, CheckCircle2,
  Cpu, Key, Send, ArrowRightLeft
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import * as d3 from 'd3';

import { Process, Token, Message, SimulationState } from './types';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const INITIAL_PROCESS_COUNT = 5;
const NODE_RADIUS = 40;
const CANVAS_SIZE = 600;
const CENTER = CANVAS_SIZE / 2;
const RING_RADIUS = 200;

export default function App() {
  // --- Simulation State ---
  const [numProcesses, setNumProcesses] = useState(INITIAL_PROCESS_COUNT);
  const [processes, setProcesses] = useState<Process[]>([]);
  const [token, setToken] = useState<Token>({ ln: [], q: [] });
  const [tokenHolder, setTokenHolder] = useState<number | null>(0);
  const [inCS, setInCS] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [logs, setLogs] = useState<{ id: string; text: string; type: 'info' | 'success' | 'warning' }[]>([]);
  const [isPaused, setIsPaused] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [stepMode, setStepMode] = useState(false);
  const [requestQueue, setRequestQueue] = useState<number[]>([]); // User-defined request sequence
  const [initialTokenHolder, setInitialTokenHolder] = useState(0);
  const [tokenHistory, setTokenHistory] = useState<number[]>([]);
  const [isCompleted, setIsCompleted] = useState(false);

  // --- Refs for Simulation Loop ---
  const lastUpdateRef = useRef<number>(0);
  const simulationRef = useRef<number>(null);

  // --- Initialization ---
  const resetSimulation = useCallback((count: number = numProcesses, initialHolder: number = initialTokenHolder) => {
    const initialProcesses: Process[] = Array.from({ length: count }, (_, i) => ({
      id: i,
      name: `P${i + 1}`,
      rn: Array(count).fill(0),
      status: 'idle',
    }));

    setProcesses(initialProcesses);
    setToken({
      ln: Array(count).fill(0),
      q: [],
    });
    setTokenHolder(initialHolder);
    setTokenHistory([initialHolder]);
    setIsCompleted(false);
    setInCS(null);
    setMessages([]);
    setLogs([{ id: Math.random().toString(), text: 'Simulation initialized.', type: 'info' }]);
    setRequestQueue([]);
  }, [numProcesses, initialTokenHolder]);

  // --- Step Mode Logic ---
  const [pendingSteps, setPendingSteps] = useState<{ label: string; action: () => void }[]>([]);

  const triggerNextStep = () => {
    if (pendingSteps.length > 0) {
      const step = pendingSteps[0];
      step.action();
      setPendingSteps(prev => prev.slice(1));
    }
  };

  const addStep = (label: string, action: () => void) => {
    if (stepMode) {
      setPendingSteps(prev => [...prev, { label, action }]);
    } else {
      action();
    }
  };

  const addLog = (text: string, type: 'info' | 'success' | 'warning' = 'info') => {
    setLogs(prev => [{ id: Math.random().toString(), text, type }, ...prev].slice(0, 50));
  };

  // --- Algorithm Actions ---
  const requestCS = (processId: number) => {
    addStep("Request generated", () => {
      setProcesses(prev => {
        if (processId >= prev.length) return prev;
        const newProcesses = [...prev];
        const p = { ...newProcesses[processId] };
        
        if (p.status !== 'idle') return prev;

        p.rn = [...p.rn];
        p.rn[processId] += 1;
        p.status = 'requesting';
        newProcesses[processId] = p;

        addLog(`${p.name} generated request with sequence number ${p.rn[processId]}`, 'info');

        // Broadcast request to all other processes
        const newMessages: Message[] = newProcesses
          .filter(other => other.id !== processId)
          .map(other => ({
            id: `req-${processId}-${other.id}-${p.rn[processId]}`,
            from: processId,
            to: other.id,
            type: 'request',
            payload: { id: processId, sn: p.rn[processId] },
            progress: 0,
          }));

        setMessages(msgs => [...msgs, ...newMessages]);
        addLog(`${p.name} broadcasting request to all other processes`, 'info');

        return newProcesses;
      });
    });
  };

  const addToSequence = (processId: number) => {
    setRequestQueue(prev => [...prev, processId]);
    addLog(`P${processId + 1} added to request sequence`, 'info');
  };

  const runNextInSequence = () => {
    if (requestQueue.length > 0) {
      const nextId = requestQueue[0];
      if (processes[nextId] && processes[nextId].status === 'idle') {
        requestCS(nextId);
        setRequestQueue(prev => prev.slice(1));
      } else if (processes[nextId] && processes[nextId].status !== 'idle') {
        // Already requesting or in CS, skip it
        setRequestQueue(prev => prev.slice(1));
      }
    }
  };

  useEffect(() => {
    if (!isPaused && requestQueue.length > 0 && inCS === null && messages.length === 0 && pendingSteps.length === 0) {
      runNextInSequence();
    }
  }, [isPaused, requestQueue, inCS, messages, processes, pendingSteps]);

  useEffect(() => {
    resetSimulation();
  }, []); // Only on mount

  const handleMessageArrival = (msg: Message) => {
    if (msg.type === 'request') {
      const { id: requesterId, sn } = msg.payload;
      setProcesses(prev => {
        if (msg.to >= prev.length) return prev;
        const newProcesses = [...prev];
        const p = { ...newProcesses[msg.to] };
        p.rn = [...p.rn];
        p.rn[requesterId] = Math.max(p.rn[requesterId], sn);
        newProcesses[msg.to] = p;

        return newProcesses;
      });
    } else if (msg.type === 'token') {
      const { token: receivedToken } = msg.payload;
      setToken(receivedToken);
      setTokenHolder(msg.to);
      setTokenHistory(prev => [...prev, msg.to]);
      setProcesses(prev => {
        if (msg.to >= prev.length) return prev;
        const newProcesses = [...prev];
        newProcesses[msg.to] = { ...newProcesses[msg.to], status: 'in_cs' };
        return newProcesses;
      });
      setInCS(msg.to);
      addLog(`P${msg.to + 1} received token and entered Critical Section`, 'success');
    }
  };

  const exitCS = (processId: number) => {
    addStep("Critical section execution finished", () => {
      setInCS(null);
      setProcesses(prev => {
        if (processId >= prev.length) return prev;
        const newProcesses = [...prev];
        newProcesses[processId] = { ...newProcesses[processId], status: 'releasing' };
        return newProcesses;
      });

      setToken(prevToken => {
        const holder = processes[processId];
        if (!holder) return prevToken;

        const newLn = [...prevToken.ln];
        const currentRN = holder.rn;
        newLn[processId] = currentRN[processId];

        const newQ = [...prevToken.q];
        // Check for new requests to add to queue
        for (let j = 0; j < numProcesses; j++) {
          if (!newQ.includes(j) && j !== processId) {
            if (currentRN[j] === newLn[j] + 1) {
              newQ.push(j);
            }
          }
        }

        addLog(`P${processId + 1} exited CS, updated LN[${processId + 1}] = ${newLn[processId]}`, 'info');
        addLog(`Token queue updated: [${newQ.map(id => id + 1).join(', ')}]`, 'info');

        // If queue not empty, pass token
        if (newQ.length > 0) {
          const nextId = newQ.shift()!;
          addStep("Token transfer", () => {
            setTokenHolder(null); // Token in transit
            setMessages(msgs => [
              ...msgs,
              {
                id: `token-${processId}-${nextId}-${Date.now()}`,
                from: processId,
                to: nextId,
                type: 'token',
                payload: { token: { ln: newLn, q: newQ } },
                progress: 0,
              }
            ]);
            addLog(`P${processId + 1} passing token to P${nextId + 1}`, 'info');
          });
        } else {
          setTokenHolder(processId);
        }

        setProcesses(prev => {
          const newProcesses = [...prev];
          newProcesses[processId] = { ...newProcesses[processId], status: 'idle' };
          return newProcesses;
        });

        return { ln: newLn, q: newQ };
      });
    });
  };

  // --- Simulation Loop ---
  useEffect(() => {
    const update = (time: number) => {
      if (isPaused) {
        lastUpdateRef.current = time;
        simulationRef.current = requestAnimationFrame(update);
        return;
      }

      const delta = (time - lastUpdateRef.current) / 1000;
      lastUpdateRef.current = time;

      // Update message progress
      setMessages(prev => {
        const next = prev.map(m => ({
          ...m,
          progress: m.progress + delta * speed * 0.5,
        }));

        const arrived = next.filter(m => m.progress >= 1);
        arrived.forEach(handleMessageArrival);

        return next.filter(m => m.progress < 1);
      });

      // If token holder is idle and not in CS, check if it should pass token
      if (tokenHolder !== null && inCS === null && pendingSteps.length === 0) {
        const holder = processes[tokenHolder];
        if (holder) {
          const newQ = [...token.q];
          let changed = false;
          for (let j = 0; j < numProcesses; j++) {
            if (!newQ.includes(j) && j !== tokenHolder) {
              if (holder.rn[j] === token.ln[j] + 1) {
                newQ.push(j);
                changed = true;
              }
            }
          }

          if (changed || newQ.length > 0) {
            if (newQ.length > 0) {
              const nextId = newQ.shift()!;
              addStep("Token holder updates queue", () => {
                setTokenHolder(null);
                setToken({ ...token, q: newQ });
                setMessages(msgs => [
                  ...msgs,
                  {
                    id: `token-${tokenHolder}-${nextId}-${Date.now()}`,
                    from: tokenHolder,
                    to: nextId,
                    type: 'token',
                    payload: { token: { ln: token.ln, q: newQ } },
                    progress: 0,
                  }
                ]);
                addLog(`P${tokenHolder + 1} passing token to P${nextId + 1}`, 'info');
              });
            }
          }
        }
      }

      simulationRef.current = requestAnimationFrame(update);
    };

    simulationRef.current = requestAnimationFrame(update);
    return () => {
      if (simulationRef.current) cancelAnimationFrame(simulationRef.current);
    };
  }, [isPaused, speed, tokenHolder, inCS, processes, token, numProcesses, pendingSteps]);

  useEffect(() => {
    if (
      processes.length > 0 &&
      requestQueue.length === 0 &&
      messages.length === 0 &&
      inCS === null &&
      pendingSteps.length === 0 &&
      processes.every(p => p.status === 'idle') &&
      !isCompleted &&
      logs.length > 1
    ) {
      setIsCompleted(true);
    }
  }, [processes, requestQueue, messages, inCS, pendingSteps, isCompleted, logs.length]);

  // --- Node Positions ---
  const nodePositions = useMemo(() => {
    const count = processes.length;
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * 2 * Math.PI - Math.PI / 2;
      return {
        id: i,
        x: CENTER + RING_RADIUS * Math.cos(angle),
        y: CENTER + RING_RADIUS * Math.sin(angle),
      };
    });
  }, [processes.length]);

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white font-sans selection:bg-orange-500/30">
      {/* Header */}
      <header className="border-b border-white/10 bg-black/50 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-orange-500 rounded-lg flex items-center justify-center shadow-lg shadow-orange-500/20">
              <Activity className="text-white w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">Suzuki–Kasami</h1>
              <p className="text-xs text-white/50 font-mono">Distributed Mutual Exclusion Simulator</p>
            </div>
          </div>
          
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2 bg-white/5 rounded-full px-4 py-1.5 border border-white/10">
                <span className="text-xs font-medium text-white/60">Step Mode</span>
                <button 
                  onClick={() => setStepMode(!stepMode)}
                  className={cn(
                    "w-8 h-4 rounded-full relative transition-colors",
                    stepMode ? "bg-orange-500" : "bg-white/20"
                  )}
                >
                  <div className={cn(
                    "absolute top-1 w-2 h-2 bg-white rounded-full transition-all",
                    stepMode ? "left-5" : "left-1"
                  )} />
                </button>
              </div>

              {stepMode && (
                <div className="flex items-center gap-3">
                  {pendingSteps.length > 0 && (
                    <div className="flex flex-col items-end">
                      <span className="text-[10px] text-orange-500 font-bold uppercase tracking-widest animate-pulse">Next Step</span>
                      <span className="text-xs text-white/80 font-medium">{pendingSteps[0].label}</span>
                    </div>
                  )}
                  <button 
                    onClick={triggerNextStep}
                    disabled={pendingSteps.length === 0}
                    className="p-2 rounded-md bg-orange-500/20 text-orange-500 hover:bg-orange-500/30 disabled:opacity-30 transition-all"
                    title="Next Step"
                  >
                    <FastForward size={20} />
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2 bg-white/5 rounded-full px-4 py-1.5 border border-white/10">
                <span className="text-xs font-medium text-white/60">Speed</span>
                <input 
                  type="range" 
                  min="0.1" 
                  max="3" 
                  step="0.1" 
                  value={speed} 
                  onChange={(e) => setSpeed(parseFloat(e.target.value))}
                  className="w-24 h-1 bg-white/20 rounded-lg appearance-none cursor-pointer accent-orange-500"
                />
                <span className="text-xs font-mono w-8 text-right">{speed.toFixed(1)}x</span>
              </div>
            
            <div className="flex items-center gap-1 bg-white/5 rounded-lg p-1 border border-white/10">
              <button 
                onClick={() => setIsPaused(!isPaused)}
                className={cn(
                  "p-2 rounded-md transition-all",
                  isPaused ? "hover:bg-green-500/20 text-green-500" : "hover:bg-orange-500/20 text-orange-500"
                )}
              >
                {isPaused ? <Play size={20} fill="currentColor" /> : <Pause size={20} fill="currentColor" />}
              </button>
              <button 
                onClick={() => resetSimulation()}
                className="p-2 rounded-md hover:bg-white/10 text-white/60 transition-all"
              >
                <RotateCcw size={20} />
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Controls & Config */}
        <div className="lg:col-span-3 space-y-6">
          <section className="bg-white/5 rounded-2xl border border-white/10 p-5 space-y-4">
            <div className="flex items-center gap-2 text-orange-500 mb-2">
              <Settings size={18} />
              <h2 className="text-sm font-bold uppercase tracking-wider">Configuration</h2>
            </div>
            
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs text-white/40 font-medium uppercase">Processes ({numProcesses})</label>
                <div className="flex gap-2">
                  {[3, 5, 7, 10].map(n => (
                    <button
                      key={n}
                      onClick={() => {
                        setNumProcesses(n);
                        resetSimulation(n, 0);
                      }}
                      className={cn(
                        "flex-1 py-2 rounded-lg text-sm font-mono border transition-all",
                        numProcesses === n 
                          ? "bg-orange-500 border-orange-400 text-white shadow-lg shadow-orange-500/20" 
                          : "bg-white/5 border-white/10 text-white/40 hover:border-white/20"
                      )}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs text-white/40 font-medium uppercase">Initial Token Holder</label>
                <select 
                  value={initialTokenHolder}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    setInitialTokenHolder(val);
                    resetSimulation(numProcesses, val);
                  }}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:border-orange-500/50"
                >
                  {processes.map(p => (
                    <option key={p.id} value={p.id} className="bg-[#1a1a1a]">P{p.id + 1}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-xs text-white/40 font-medium uppercase">Queue Request</label>
                <div className="grid grid-cols-3 gap-2">
                  {processes.map(p => (
                    <button
                      key={p.id}
                      onClick={() => addToSequence(p.id)}
                      className="py-2 rounded-lg text-xs font-mono border bg-white/5 border-white/10 text-white hover:bg-white/10 hover:border-white/30 transition-all"
                    >
                      + {p.name}
                    </button>
                  ))}
                </div>
              </div>

              {requestQueue.length > 0 && (
                <div className="space-y-2">
                  <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Request Sequence</label>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-3 flex items-center gap-2 flex-wrap min-h-[40px]">
                    {requestQueue.map((pid, i) => (
                      <React.Fragment key={i}>
                        <div className="bg-blue-500/20 border border-blue-500/50 text-blue-400 px-2 py-1 rounded text-[10px] font-mono font-bold">
                          P{pid + 1}
                        </div>
                        {i < requestQueue.length - 1 && <ChevronRight size={10} className="text-white/20" />}
                      </React.Fragment>
                    ))}
                    <button 
                      onClick={() => setRequestQueue([])}
                      className="ml-auto text-[10px] text-red-400 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {inCS !== null && (
                <div className="pt-4 border-t border-white/10">
                  <button
                    onClick={() => exitCS(inCS)}
                    className="w-full py-3 bg-red-500 hover:bg-red-600 text-white rounded-xl font-bold text-sm shadow-lg shadow-red-500/20 transition-all flex items-center justify-center gap-2"
                  >
                    <Key size={16} />
                    Release CS (P{inCS + 1})
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="bg-white/5 rounded-2xl border border-white/10 p-5 overflow-hidden flex flex-col h-[400px]">
            <div className="flex items-center gap-2 text-blue-400 mb-4">
              <Info size={18} />
              <h2 className="text-sm font-bold uppercase tracking-wider">Event Log</h2>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 custom-scrollbar pr-2">
              <AnimatePresence initial={false}>
                {logs.map((log) => (
                  <motion.div
                    key={log.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    className={cn(
                      "text-xs p-3 rounded-xl border flex gap-3",
                      log.type === 'info' && "bg-white/5 border-white/10 text-white/70",
                      log.type === 'success' && "bg-green-500/10 border-green-500/30 text-green-400",
                      log.type === 'warning' && "bg-orange-500/10 border-orange-500/30 text-orange-400"
                    )}
                  >
                    <div className="mt-0.5">
                      {log.type === 'info' && <ChevronRight size={14} />}
                      {log.type === 'success' && <CheckCircle2 size={14} />}
                      {log.type === 'warning' && <AlertCircle size={14} />}
                    </div>
                    <span className="leading-relaxed">{log.text}</span>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </section>
        </div>

        {/* Middle: Visualization */}
        <div className="lg:col-span-6 bg-white/5 rounded-3xl border border-white/10 relative overflow-hidden flex items-center justify-center min-h-[600px]">
          {/* Background Grid */}
          <div className="absolute inset-0 opacity-10 pointer-events-none" 
            style={{ 
              backgroundImage: 'radial-gradient(circle at 2px 2px, white 1px, transparent 0)',
              backgroundSize: '40px 40px'
            }} 
          />
          
          <svg width={CANVAS_SIZE} height={CANVAS_SIZE} className="relative z-10">
            {/* Connections */}
            <g>
              {nodePositions.map((p1, i) => 
                nodePositions.slice(i + 1).map(p2 => (
                  <line
                    key={`${p1.id}-${p2.id}`}
                    x1={p1.x} y1={p1.y}
                    x2={p2.x} y2={p2.y}
                    stroke="white"
                    strokeWidth="1"
                    strokeOpacity="0.05"
                  />
                ))
              )}
            </g>

            {/* Messages */}
            <g>
              {messages.map(msg => {
                const from = nodePositions[msg.from];
                const to = nodePositions[msg.to];
                if (!from || !to) return null;
                const x = from.x + (to.x - from.x) * msg.progress;
                const y = from.y + (to.y - from.y) * msg.progress;
                
                return (
                  <motion.g key={msg.id}>
                    <circle
                      cx={x} cy={y}
                      r={msg.type === 'token' ? 8 : 4}
                      fill={msg.type === 'token' ? '#f97316' : '#3b82f6'}
                      className={cn(msg.type === 'token' && "animate-pulse")}
                    />
                    {msg.type === 'token' && (
                      <circle
                        cx={x} cy={y}
                        r={12}
                        stroke="#f97316"
                        strokeWidth="2"
                        fill="none"
                        className="animate-ping"
                      />
                    )}
                  </motion.g>
                );
              })}
            </g>

            {/* Nodes */}
            {nodePositions.map((pos, i) => {
              const p = processes[i];
              const isTokenHolder = tokenHolder === i;
              const isActive = inCS === i;

              return (
                <g key={pos.id}>
                  {/* Glow effect for active node */}
                  {isActive && (
                    <circle
                      cx={pos.x} cy={pos.y}
                      r={NODE_RADIUS + 10}
                      fill="rgba(239, 68, 68, 0.2)"
                      className="animate-pulse"
                    />
                  )}
                  
                  {/* Main Node Circle */}
                  <circle
                    cx={pos.x} cy={pos.y}
                    r={NODE_RADIUS}
                    fill={isActive ? '#ef4444' : '#1a1a1a'}
                    stroke={isActive ? '#f87171' : isTokenHolder ? '#f97316' : 'rgba(255,255,255,0.1)'}
                    strokeWidth={isActive || isTokenHolder ? 3 : 1}
                    className="transition-colors duration-300"
                  />

                  {/* Token Indicator */}
                  {isTokenHolder && (
                    <motion.g
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      className="text-orange-500"
                    >
                      <circle
                        cx={pos.x + 25} cy={pos.y - 25}
                        r={12}
                        fill="#f97316"
                        className="shadow-lg shadow-orange-500/50"
                      />
                      <Key 
                        x={pos.x + 17} y={pos.y - 33} 
                        size={16} 
                        className="text-white"
                      />
                    </motion.g>
                  )}

                  {/* Process Name */}
                  <text
                    x={pos.x} y={pos.y}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="white"
                    className="text-sm font-bold font-mono pointer-events-none"
                  >
                    {p.name}
                  </text>

                  {/* Status Label */}
                  <text
                    x={pos.x} y={pos.y + NODE_RADIUS + 15}
                    textAnchor="middle"
                    fill={isActive ? '#ef4444' : p.status === 'requesting' ? '#3b82f6' : 'rgba(255,255,255,0.4)'}
                    className="text-[10px] font-bold uppercase tracking-widest pointer-events-none"
                  >
                    {isActive ? 'Critical Section' : p.status}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Overlay Labels */}
          <div className="absolute bottom-6 left-6 flex gap-4">
            <div className="flex items-center gap-2 bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
              <div className="w-2 h-2 rounded-full bg-blue-500" />
              <span className="text-[10px] uppercase font-bold tracking-tighter text-white/60">Request Message</span>
            </div>
            <div className="flex items-center gap-2 bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
              <div className="w-2 h-2 rounded-full bg-orange-500" />
              <span className="text-[10px] uppercase font-bold tracking-tighter text-white/60">Token Message</span>
            </div>
          </div>
        </div>

        {/* Right: Data Structures */}
        <div className="lg:col-span-3 space-y-6">
          <section className="bg-white/5 rounded-2xl border border-white/10 p-5 space-y-4">
            <div className="flex items-center gap-2 text-purple-400 mb-2">
              <Database size={18} />
              <h2 className="text-sm font-bold uppercase tracking-wider">Token State</h2>
            </div>
            
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest">LN Array</label>
                  <span className="text-[10px] text-white/20 font-mono">Last Satisfied</span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {token.ln.map((val, i) => (
                    <div key={i} className="bg-white/5 border border-white/10 rounded p-1 text-center">
                      <div className="text-[8px] text-white/30 mb-0.5">P{i + 1}</div>
                      <div className="text-xs font-mono font-bold text-purple-400">{val}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Token Queue (Q)</label>
                <div className="bg-white/5 border border-white/10 rounded-xl p-3 min-h-[60px] flex items-center gap-2 flex-wrap">
                  {token.q.length === 0 ? (
                    <span className="text-xs text-white/20 italic">Empty</span>
                  ) : (
                    token.q.map((pid, i) => (
                      <React.Fragment key={pid}>
                        <div className="bg-purple-500/20 border border-purple-500/50 text-purple-400 px-2 py-1 rounded text-xs font-mono font-bold">
                          P{pid + 1}
                        </div>
                        {i < token.q.length - 1 && <ChevronRight size={12} className="text-white/20" />}
                      </React.Fragment>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>

          <section className="bg-white/5 rounded-2xl border border-white/10 p-5 space-y-4 overflow-hidden flex flex-col max-h-[500px]">
            <div className="flex items-center gap-2 text-green-400 mb-2">
              <Cpu size={18} />
              <h2 className="text-sm font-bold uppercase tracking-wider">Process RN Arrays</h2>
            </div>
            
            <div className="space-y-4 overflow-y-auto custom-scrollbar pr-2">
              {processes.map(p => (
                <div key={p.id} className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold font-mono text-white/60">{p.name}</span>
                    <span className={cn(
                      "text-[8px] px-1.5 py-0.5 rounded uppercase font-bold tracking-tighter",
                      p.status === 'idle' ? "bg-white/10 text-white/40" : "bg-blue-500/20 text-blue-400"
                    )}>
                      {p.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {p.rn.map((val, i) => (
                      <div 
                        key={i} 
                        className={cn(
                          "border rounded p-1 text-center transition-colors",
                          i === p.id ? "bg-blue-500/10 border-blue-500/30" : "bg-white/5 border-white/10"
                        )}
                      >
                        <div className="text-[8px] text-white/20 mb-0.5">P{i + 1}</div>
                        <div className={cn(
                          "text-[10px] font-mono font-bold",
                          i === p.id ? "text-blue-400" : "text-white/60"
                        )}>{val}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
      
      {/* Completion Summary Modal */}
      <AnimatePresence>
        {isCompleted && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-black/80 backdrop-blur-sm"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="bg-[#1a1a1a] border border-white/10 rounded-3xl p-8 max-w-md w-full shadow-2xl shadow-green-500/10 space-y-6"
            >
              <div className="flex flex-col items-center text-center space-y-3">
                <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center mb-2">
                  <CheckCircle2 className="text-green-500 w-10 h-10" />
                </div>
                <h2 className="text-2xl font-bold tracking-tight">Simulation Completed</h2>
                <p className="text-white/50 text-sm">All requests have been satisfied and the system is back to idle state.</p>
              </div>

              <div className="space-y-4">
                <div className="bg-white/5 rounded-2xl p-4 border border-white/10 space-y-3">
                  <div className="flex items-center gap-2 text-purple-400">
                    <ArrowRightLeft size={16} />
                    <span className="text-[10px] font-bold uppercase tracking-wider">Token Movement Order</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {tokenHistory.map((pid, i) => (
                      <React.Fragment key={i}>
                        <div className="bg-purple-500/20 border border-purple-500/50 text-purple-400 px-2 py-1 rounded text-xs font-mono font-bold">
                          P{pid + 1}
                        </div>
                        {i < tokenHistory.length - 1 && <ChevronRight size={12} className="text-white/20" />}
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                <div className="bg-white/5 rounded-2xl p-4 border border-white/10 space-y-3">
                  <div className="flex items-center gap-2 text-green-400">
                    <Database size={16} />
                    <span className="text-[10px] font-bold uppercase tracking-wider">Final LN Array</span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {token.ln.map((val, i) => (
                      <div key={i} className="bg-white/5 border border-white/10 rounded p-1 text-center">
                        <div className="text-[8px] text-white/30 mb-0.5">P{i + 1}</div>
                        <div className="text-xs font-mono font-bold text-green-400">{val}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <button 
                onClick={() => setIsCompleted(false)}
                className="w-full py-4 bg-white text-black rounded-2xl font-bold text-sm hover:bg-white/90 transition-all shadow-lg shadow-white/5"
              >
                Dismiss Summary
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.2);
        }
      `}</style>
    </div>
  );
}
