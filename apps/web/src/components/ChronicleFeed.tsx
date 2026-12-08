import { useEffect, useRef } from 'react';
import type { ChronicleItem } from '../lib/chronicleStorage.js';

export interface ChronicleFeedProps {
  items: ChronicleItem[];
}

function renderParagraphs(prose: string, isStreaming?: boolean) {
  const segments = prose
    .split(/\n{2,}/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  if (segments.length === 0) {
    if (!isStreaming) {
      return null;
    }
    return (
      <p className="whitespace-pre-wrap">
        <span
          className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[0.12em] bg-[#9e825a] align-baseline animate-ink-caret"
          aria-hidden="true"
        />
      </p>
    );
  }

  return segments.map((paragraph, index) => {
    const isLast = index === segments.length - 1;
    return (
      <p key={index} className="whitespace-pre-wrap">
        {paragraph}
        {isLast && isStreaming ? (
          <span
            className="ml-1 inline-block h-[0.95em] w-[2px] translate-y-[0.12em] bg-[#9e825a] align-baseline animate-ink-caret"
            aria-hidden="true"
          />
        ) : null}
      </p>
    );
  });
}

function ChronicleEntryBlock({ item }: { item: ChronicleItem }) {
  switch (item.kind) {
    case 'ROOM_ENTRY_SNAPSHOT':
      return (
        <article
          data-testid="chronicle-entry"
          data-entry-kind="ROOM_ENTRY_SNAPSHOT"
          data-channel="public"
          className="space-y-3 border-t border-[#2c2620]/80 pt-6 first:border-t-0 first:pt-0"
        >
          {item.locationTitle ? (
            <h2 className="font-chronicle text-[0.82rem] uppercase tracking-[0.22em] text-[#9e825a]">
              {item.locationTitle}
            </h2>
          ) : null}
          <div className="font-chronicle space-y-4 text-[1.0625rem] leading-[1.85] text-[#e0d7c9] sm:text-[1.125rem]">
            {renderParagraphs(item.prose, item.isStreaming)}
          </div>
        </article>
      );

    case 'PUBLIC_SCENE':
      return (
        <article
          data-testid="chronicle-entry"
          data-entry-kind="PUBLIC_SCENE"
          data-channel="public"
          data-streaming={item.isStreaming ? 'true' : 'false'}
          className="space-y-3"
        >
          {item.playerInputEcho ? (
            <p className="font-chronicle border-l border-[#362f28] pl-3.5 text-[0.96rem] leading-[1.7] text-[#8f8476]">
              {item.playerInputEcho}
            </p>
          ) : null}
          <div className="font-chronicle space-y-4 text-[1.0625rem] leading-[1.85] text-[#d8cfc2] sm:text-[1.125rem]">
            {renderParagraphs(item.prose, item.isStreaming)}
          </div>
        </article>
      );

    case 'PRIVATE_CUE':
      return (
        <aside
          data-testid="chronicle-entry"
          data-entry-kind="PRIVATE_CUE"
          data-channel="private"
          aria-label="Private perception"
          className="border-l border-[#944234]/50 pl-4 sm:pl-5"
        >
          <div className="font-chronicle space-y-3 text-[1rem] italic leading-[1.8] text-[#cbb69b] sm:text-[1.05rem]">
            {renderParagraphs(item.prose, item.isStreaming)}
          </div>
        </aside>
      );

    case 'WHISPER_EXCHANGE':
      return (
        <aside
          data-testid="chronicle-entry"
          data-entry-kind="WHISPER_EXCHANGE"
          data-channel="whisper"
          aria-label="Hushed whisper"
          className="border-l border-[#6f665b]/50 pl-5 sm:pl-6"
        >
          <div className="font-chronicle space-y-3 text-[0.98rem] italic leading-[1.8] text-[#b4aaa0] sm:text-[1.03rem]">
            {renderParagraphs(item.prose, item.isStreaming)}
          </div>
        </aside>
      );

    case 'SYSTEM_CHRONICLE':
      return (
        <aside
          data-testid="chronicle-entry"
          data-entry-kind="SYSTEM_CHRONICLE"
          data-channel="chronicle"
          className="py-1 text-center"
        >
          <div className="font-chronicle space-y-2 text-[0.96rem] italic leading-[1.75] text-[#9e825a]/90">
            {renderParagraphs(item.prose, item.isStreaming)}
          </div>
        </aside>
      );

    case 'ONBOARDING_PROSE':
      return (
        <article
          data-testid="chronicle-entry"
          data-entry-kind="ONBOARDING_PROSE"
          data-channel="public"
          className="space-y-4"
        >
          <div className="font-chronicle space-y-4 text-[1.0625rem] leading-[1.85] text-[#dcd3c5] sm:text-[1.125rem]">
            {renderParagraphs(item.prose, item.isStreaming)}
          </div>
        </article>
      );

    case 'PLAYER_ECHO':
      return (
        <div
          data-testid="chronicle-entry"
          data-entry-kind="PLAYER_ECHO"
          data-channel="self"
          className="border-l border-[#3a322a] pl-3.5"
        >
          <p className="font-chronicle whitespace-pre-wrap text-[0.98rem] leading-[1.72] text-[#94887a]">
            {item.prose}
          </p>
        </div>
      );

    case 'DIEGETIC_NOTICE':
      return (
        <p
          data-testid="chronicle-entry"
          data-entry-kind="DIEGETIC_NOTICE"
          data-channel="notice"
          role="status"
          className="font-chronicle text-[0.95rem] italic leading-[1.75] text-[#b87a6b]"
        >
          {item.prose}
        </p>
      );
  }
}

export function ChronicleFeed({ items }: ChronicleFeedProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef<boolean>(true);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distanceFromBottom < 96;
  };

  useEffect(() => {
    if (!pinnedToBottomRef.current) {
      return;
    }
    if (bottomRef.current && typeof bottomRef.current.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [items]);

  return (
    <main
      ref={containerRef}
      onScroll={handleScroll}
      aria-label="Living Chronicle"
      className="chronicle-scroll flex-1 overflow-y-auto px-5 py-7 sm:px-8 sm:py-10"
    >
      <div
        className="mx-auto flex w-full max-w-2xl flex-col gap-6 pb-8"
        data-testid="chronicle-feed"
      >
        {items.map((item) => (
          <ChronicleEntryBlock key={item.id} item={item} />
        ))}
        <div ref={bottomRef} aria-hidden="true" />
      </div>
    </main>
  );
}
