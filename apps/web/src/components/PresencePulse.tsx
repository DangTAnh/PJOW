import type { RoomActorMode } from '@pjow/protocol';
import type { ConnectionPhase } from '../hooks/useChronicleSocket.js';

export interface PresencePulseProps {
  phase: ConnectionPhase;
  processingMode: RoomActorMode | null;
  isStreaming: boolean;
}

function getAtmosphericCue(mode: RoomActorMode): string {
  switch (mode) {
    case 'SOLO_FIFO':
      return 'The air shifts in answer…';
    case 'ADAPTIVE_BATCH':
      return 'Voices and footsteps converge in the dark…';
    case 'TACTICAL_ROUND':
      return 'Stances lock and breaths narrow in silence…';
  }
}

export function ConnectionStatusLine({ phase }: { phase: ConnectionPhase }) {
  const meta: Record<ConnectionPhase, { dot: string; label: string }> = {
    awaiting_seal: { dot: 'bg-[#9e825a]/70', label: 'threshold' },
    connecting: { dot: 'bg-[#9e825a] animate-ember-breathe', label: 'attuning' },
    connected: { dot: 'bg-[#7b8b63]/85', label: 'chronicle live' },
    reconnecting: { dot: 'bg-[#944234] animate-ember-breathe', label: 'mending link' },
    disconnected: { dot: 'bg-[#5a5248]', label: 'stillness' },
  };

  const current = meta[phase];

  return (
    <span
      className="font-status inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-[#7a7063]"
      data-testid="connection-status"
      aria-live="polite"
    >
      <span
        className={`inline-block h-1.5 w-1.5 rounded-full ${current.dot}`}
        aria-hidden="true"
      />
      <span>{current.label}</span>
    </span>
  );
}

export function PresencePulse({ phase, processingMode, isStreaming }: PresencePulseProps) {
  if (!processingMode && !isStreaming && phase !== 'reconnecting') {
    return null;
  }

  const cueText = processingMode
    ? getAtmosphericCue(processingMode)
    : isStreaming
      ? 'Ink still wet upon the page…'
      : 'Listening through the fog for the chronicle…';

  return (
    <div
      className="mx-auto flex w-full max-w-2xl items-center gap-2.5 px-5 py-2 text-[0.92rem] italic text-[#8a7e6e]"
      data-testid="presence-pulse"
      role="status"
      aria-live="polite"
    >
      <span
        className="inline-block h-1.5 w-1.5 rounded-full bg-[#944234] animate-ember-breathe"
        aria-hidden="true"
      />
      <span className="font-chronicle">{cueText}</span>
    </div>
  );
}
