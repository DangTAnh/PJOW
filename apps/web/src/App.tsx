import { ChronicleFeed } from './components/ChronicleFeed.js';
import { NaturalInputBar } from './components/NaturalInputBar.js';
import { ConnectionStatusLine, PresencePulse } from './components/PresencePulse.js';
import {
  useChronicleSocket,
  type UseChronicleSocketOptions,
} from './hooks/useChronicleSocket.js';

export interface AppProps {
  socketOptions?: UseChronicleSocketOptions;
}

export function App({ socketOptions }: AppProps) {
  const {
    phase,
    items,
    locationTitle,
    processingMode,
    isStreaming,
    onboardingRequired,
    submitNaturalInput,
  } = useChronicleSocket(socketOptions);

  return (
    <div className="flex h-dvh min-h-dvh flex-col bg-[#0c0b0a] text-[#d8cfc2]">
      <header className="border-b border-[#1e1a16]/90 px-5 py-3 sm:px-8">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4">
          <h1
            className="font-chronicle truncate text-[0.88rem] uppercase tracking-[0.22em] text-[#a69885]"
            data-testid="chronicle-heading"
          >
            {locationTitle ?? 'Valdris March'}
          </h1>
          <ConnectionStatusLine phase={phase} />
        </div>
      </header>

      <ChronicleFeed items={items} />

      <PresencePulse
        phase={phase}
        processingMode={processingMode}
        isStreaming={isStreaming}
      />

      <NaturalInputBar
        phase={phase}
        onboardingRequired={onboardingRequired}
        onSubmit={submitNaturalInput}
      />
    </div>
  );
}

export default App;
