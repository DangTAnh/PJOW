import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ConnectionPhase } from '../hooks/useChronicleSocket.js';

export interface NaturalInputBarProps {
  phase: ConnectionPhase;
  onboardingRequired: boolean;
  onSubmit: (rawText: string) => void;
}

export function NaturalInputBar({
  phase,
  onboardingRequired,
  onSubmit,
}: NaturalInputBarProps) {
  const [draft, setDraft] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const placeholder =
    phase === 'awaiting_seal'
      ? 'Speak your alpha invite seal…'
      : onboardingRequired
        ? 'Name yourself and tell the dark what you do…'
        : 'Say what you do, speak, or whisper into the dark…';

  const commitDraft = () => {
    const cleaned = draft.trim();
    if (!cleaned) {
      return;
    }
    onSubmit(cleaned);
    setDraft('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    commitDraft();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commitDraft();
    }
  };

  const handleChange = (value: string) => {
    setDraft(value);
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
    }
  };

  return (
    <footer className="border-t border-[#221d18]/90 bg-[#0c0b0a]/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-sm sm:px-8 sm:pt-4">
      <form
        onSubmit={handleSubmit}
        className="mx-auto w-full max-w-2xl"
        aria-label="Chronicle natural language input"
      >
        <div className="rounded-sm border border-[#2d2721] bg-[#13110f]/95 px-4 py-2.5 transition-colors focus-within:border-[#786144]">
          <textarea
            ref={textareaRef}
            rows={1}
            maxLength={400}
            enterKeyHint="send"
            autoComplete="off"
            spellCheck
            value={draft}
            onChange={(event) => handleChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Speak or act in the chronicle"
            data-testid="natural-input"
            className="font-chronicle block max-h-36 w-full resize-none bg-transparent text-[1.02rem] leading-relaxed text-[#e6ddd0] placeholder:italic placeholder:text-[#655c51] focus:outline-none sm:text-[1.0625rem]"
          />
        </div>
      </form>
    </footer>
  );
}
